import { BadRequestException, HttpException, Inject, Injectable, Logger, NotFoundException, forwardRef } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EMPTY_CONTENT_FILTER_RULES, type BookQuery, type FanficWatch, type LibraryFanficCheckStatus } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookService } from '../book/book.service';
import { FanficWatchService } from '../fanfic-watch/fanfic-watch.service';
import { LibraryService } from '../library/library.service';
import { UploadService } from '../upload/upload.service';
import { ao3NavigateUrl } from './ao3/fetch-url';
import { buildAssistedWorkSnapshot } from './assisted/build-assisted-snapshot';
import type { AssistedFanficImportDto } from './dto/assisted-import.dto';
import type { AssistedLightMetaDto } from './dto/assisted-light-meta.dto';
import type { ImportFromLinkDto } from './dto/import-from-link.dto';
import { buildEpub, type EpubBuildResult } from './epub/builder';
import { FANFIC_DETECT_BATCH_SIZE } from './fanfic-detect.schedule';
import { FanficFieldsService } from './fanfic-fields.service';
import { FanficSiteAdapterService } from './fanfic-site-adapter.service';
import { FicHubClient } from './fichub/fichub.client';
import { FicHubError } from './fichub/fichub.types';
import { snapshotFromFicHubMeta } from './fichub/snapshot-from-fichub';
import { LINK_FIELD_LABEL } from './metadata/desired-fields';
import { mapWorkToMetadata } from './metadata/map-work';
import { canonicalizeFanficUrl } from './sites/canonical-url';
import { sleep } from './sites/dom';
import type { ScrapeProgressFn } from './sites/scrape-progress';
import type { WorkSnapshot } from './sites/types';
import { lightMetaFromAo3Html } from './update/ao3-light-html';
import { isUpdateAvailable, toBookOrbitUpdatedAt } from './update/compare';
import {
  LIGHT_META_AO3_429_RETRIES,
  LIGHT_META_AO3_CIRCUIT_FAILURES,
  LIGHT_META_AO3_WARMUP_TIMEOUT_MS,
  LIGHT_META_LIBRARY_GAP_MS,
  ao3LibraryRateLimitWaitMs,
  gapBeforeNextFetch,
  sourcePollOrder,
} from './update/politeness';

export type { ImportFromLinkDto };

export type { LibraryFanficCheckStatus };

function idleLibraryCheckStatus(libraryId: number): LibraryFanficCheckStatus {
  return {
    libraryId,
    status: 'idle',
    total: 0,
    checked: 0,
    updatesFound: 0,
    failed: 0,
    pendingBookIds: [],
    currentBookId: null,
    startedAt: null,
    finishedAt: null,
    failures: [],
    assistNeeded: [],
  };
}

@Injectable()
export class FanficScrapeService {
  private readonly logger = new Logger(FanficScrapeService.name);
  private readonly pullInFlight = new Set<string>();
  /** In-memory library light-check jobs keyed by `userId:libraryId`. */
  private readonly libraryChecks = new Map<string, LibraryFanficCheckStatus>();

  constructor(
    private readonly adapters: FanficSiteAdapterService,
    private readonly fields: FanficFieldsService,
    private readonly uploads: UploadService,
    private readonly fichub: FicHubClient,
    @Inject(forwardRef(() => BookService)) private readonly books: BookService,
    private readonly libraries: LibraryService,
    @Inject(forwardRef(() => FanficWatchService)) private readonly fanficWatch: FanficWatchService,
  ) {}

  /**
   * Fire-and-forget Nest Pull: scrape + EPUB + replaceEpub.
   * Keeps existing pullRequestedAt / progress columns so the UI polls as today.
   */
  scheduleServerPull(bookId: number, user: RequestUser): void {
    const key = `${user.id}:${bookId}`;
    if (this.pullInFlight.has(key)) return;
    this.pullInFlight.add(key);
    void this.executeServerPull(bookId, user)
      .catch((error) => {
        this.logger.error(
          `[fanfic_scrape.pull] [fail] bookId=${bookId} userId=${user.id} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - server pull failed`,
        );
      })
      .finally(() => this.pullInFlight.delete(key));
  }

  async executeServerPull(bookId: number, user: RequestUser) {
    const event = 'fanfic_scrape.pull';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] bookId=${bookId} userId=${user.id} - server pull started`);

    const watch = await this.fanficWatch.getForBook(bookId, user);
    if (!watch?.enabled) throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
    // Live Link wins over a stale watch.sourceUrl (e.g. user changed Link then clicked Pull).
    const sourceUrl = await this.fanficWatch.resolveLiveSourceUrl(bookId, user);
    if (!sourceUrl) throw new BadRequestException('Watch has no source URL.');

    try {
      await this.fanficWatch.reportPullProgress(bookId, user, { stage: 'scrape', detail: 'Fetching from source…', percent: 2 });

      const onProgress: ScrapeProgressFn = (detail, percent, current, total) => {
        void this.fanficWatch
          .reportPullProgress(bookId, user, {
            stage: 'scrape',
            detail,
            percent: percent ?? null,
            current: current ?? null,
            total: total ?? null,
          })
          .catch(() => undefined);
      };

      const { source } = this.adapters.resolveFetchUrl(sourceUrl);
      let snapshot: WorkSnapshot;
      let epub: EpubBuildResult;
      if (source === 'ffn') {
        const bundle = await this.resolveFfnWorkBundle(sourceUrl, onProgress);
        snapshot = bundle.snapshot;
        epub = bundle.epub;
        await this.fanficWatch.reportPullProgress(bookId, user, {
          stage: 'epub',
          detail: bundle.epubSource === 'fichub' ? 'Using FicHub EPUB…' : 'Built EPUB from Nest scrape…',
          percent: 90,
        });
      } else {
        snapshot = await this.adapters.scrapeFullWork(sourceUrl, onProgress);
        await this.fanficWatch.reportPullProgress(bookId, user, { stage: 'epub', detail: 'Building EPUB…', percent: 90 });
        epub = await buildEpub(snapshot);
      }

      await this.fanficWatch.reportPullProgress(bookId, user, { stage: 'upload', detail: 'Replacing library file…', percent: 95 });
      const tempDir = await mkdtemp(join(tmpdir(), 'bookorbit-fanfic-pull-'));
      try {
        const path = join(tempDir, epub.filename);
        await writeFile(path, epub.buffer);
        await this.fanficWatch.replaceEpub(bookId, user, epub.filename, createReadStream(path), {
          chapterCount: snapshot.chapters.length,
          wordCount: snapshot.wordCount ?? null,
          updatedAt: toBookOrbitUpdatedAt(snapshot.updatedAt) ?? null,
          site: snapshot.source,
        });
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
      }

      // Apply metadata after replace (best-effort).
      try {
        const detail = await this.books.getDetail(bookId, user);
        const ensured = await this.fields.ensureForLibrary(detail.libraryId, user);
        const mapped = mapWorkToMetadata(snapshot, detail.libraryId, ensured.fields);
        await this.books.updateMetadata(bookId, mapped.dto, user);
      } catch (metaErr) {
        this.logger.warn(
          `[${event}] [end] bookId=${bookId} metadataWarn="${sanitizeLogValue(metaErr instanceof Error ? metaErr.message : String(metaErr))}" - pull metadata patch failed`,
        );
      }

      this.logger.log(`[${event}] [end] bookId=${bookId} userId=${user.id} durationMs=${Date.now() - startedAt} - server pull completed`);
    } catch (error) {
      await this.fanficWatch
        .reportPullProgress(bookId, user, {
          stage: 'error',
          detail: error instanceof Error ? error.message.slice(0, 500) : 'Pull failed',
        })
        .catch(() => undefined);
      throw error;
    }
  }

  /** Light meta check for one watched book (Nest Check now). */
  async checkNow(bookId: number, user: RequestUser) {
    const event = 'fanfic_scrape.check';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] bookId=${bookId} userId=${user.id} - check now started`);

    const watch = await this.fanficWatch.getForBook(bookId, user);
    if (!watch?.enabled) throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
    const sourceUrl = await this.fanficWatch.resolveLiveSourceUrl(bookId, user);
    if (!sourceUrl) throw new BadRequestException('Watch has no source URL.');

    const meta = await this.adapters.fetchLightMeta(sourceUrl);
    const result = await this.fanficWatch.reportUpdate(bookId, user, {
      chapterCount: meta.chapterCount,
      wordCount: meta.wordCount,
      updatedAt: toBookOrbitUpdatedAt(meta.updatedAt) ?? undefined,
      site: meta.source,
      unchanged: !isUpdateAvailable(meta, watch),
    });

    // Auto-pull may have queued; run Nest pull if so.
    if (result.pullRequestedAt) {
      this.scheduleServerPull(bookId, user);
    }

    this.logger.log(
      `[${event}] [end] bookId=${bookId} updateAvailable=${result.updateAvailable} durationMs=${Date.now() - startedAt} - check now completed`,
    );
    return result;
  }

  /** Snapshot of the in-memory library light-check job (survives page refresh via GET). */
  getLibraryCheckStatus(libraryId: number, user: RequestUser): LibraryFanficCheckStatus {
    return this.libraryChecks.get(`${user.id}:${libraryId}`) ?? idleLibraryCheckStatus(libraryId);
  }

  /**
   * Library header “Scan FanFics”: start (or resume reporting) a background light-meta
   * pass for every enabled Watch+Link. Flags update-available only; never queues Pull/EPUB.
   * Returns immediately with progress so the client can poll + show per-book Checking badges.
   */
  async startLibraryCheck(libraryId: number, user: RequestUser): Promise<LibraryFanficCheckStatus> {
    const lockKey = `${user.id}:${libraryId}`;
    const existing = this.libraryChecks.get(lockKey);
    if (existing?.status === 'running') return existing;

    const library = await this.libraries.findOne(libraryId);
    if (!library) throw new NotFoundException(`Library ${libraryId} not found`);

    const { items } = await this.fanficWatch.list(user, { enabled: true, libraryId });
    const watches = items
      .filter((w) => Boolean(w.sourceUrl?.trim()))
      .sort((a, b) => sourcePollOrder(a.site) - sourcePollOrder(b.site) || a.bookId - b.bookId);
    const pendingBookIds = watches.map((w) => w.bookId);
    const startedAt = new Date().toISOString();
    const status: LibraryFanficCheckStatus = {
      libraryId,
      status: 'running',
      total: watches.length,
      checked: 0,
      updatesFound: 0,
      failed: 0,
      pendingBookIds: [...pendingBookIds],
      currentBookId: pendingBookIds[0] ?? null,
      startedAt,
      finishedAt: null,
      failures: [],
      assistNeeded: [],
    };
    this.libraryChecks.set(lockKey, status);

    void this.runLibraryCheck(libraryId, user, lockKey, watches).catch((error) => {
      this.logger.error(
        `[fanfic_scrape.check_library] [fail] libraryId=${libraryId} userId=${user.id} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - library light check crashed`,
      );
      const current = this.libraryChecks.get(lockKey);
      if (current && current.status === 'running') {
        current.status = 'completed';
        current.finishedAt = new Date().toISOString();
        current.pendingBookIds = [];
        current.currentBookId = null;
      }
    });

    return status;
  }

  private async runLibraryCheck(libraryId: number, user: RequestUser, lockKey: string, watches: FanficWatch[]): Promise<void> {
    const event = 'fanfic_scrape.check_library';
    const wallStarted = Date.now();
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} total=${watches.length} - library light check started`);

    const status = this.libraryChecks.get(lockKey);
    if (!status) return;

    const hasAo3 = watches.some((w) => w.site === 'ao3' || /archiveofourown\.org/i.test(w.sourceUrl ?? ''));
    if (hasAo3) {
      const warmMs = await this.adapters.warmAo3Connection(LIGHT_META_AO3_WARMUP_TIMEOUT_MS);
      this.logger.log(`[${event}] [end] libraryId=${libraryId} warmAo3Ms=${warmMs} - ao3 connection warm completed`);
    }

    // Library Scan FanFics: try every AO3 book sequentially. No Ao3CircuitOpen skip.
    for (let i = 0; i < watches.length; i++) {
      const watch = watches[i]!;
      status.currentBookId = watch.bookId;
      // Include the book currently fetching so the client can show a Checking badge.
      status.pendingBookIds = watches.slice(i).map((w) => w.bookId);
      const itemStarted = Date.now();
      const isAo3 = watch.site === 'ao3' || /archiveofourown\.org/i.test(watch.sourceUrl ?? '');

      try {
        const result = await this.checkLightOnlyWithAo3Pause(watch.bookId, user, {
          watch,
          sourceUrl: watch.sourceUrl,
          isAo3,
          logContext: { event, libraryId },
        });
        status.checked += 1;
        if (result.updateAvailable) status.updatesFound += 1;
        this.logger.log(
          `[${event}] [end] libraryId=${libraryId} bookId=${watch.bookId} updateAvailable=${result.updateAvailable} durationMs=${Date.now() - itemStarted} - library light check item completed`,
        );
      } catch (error) {
        status.failed += 1;
        if (status.failures.length < 10) {
          status.failures.push({
            bookId: watch.bookId,
            error: (error instanceof Error ? error.message : String(error)).slice(0, 200),
          });
        }
        const sourceUrl = watch.sourceUrl?.trim() ?? '';
        const needsAssist = Boolean(isAo3 && sourceUrl && this.isAo3AssistableFailure(error));
        if (needsAssist) {
          status.assistNeeded.push({ bookId: watch.bookId, sourceUrl, site: 'ao3' });
        }
        this.logger.warn(
          `[${event}] [fail] libraryId=${libraryId} bookId=${watch.bookId} durationMs=${Date.now() - itemStarted} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" assistNeeded=${needsAssist} - library light check item failed`,
        );
      }
      // Drop this book from Checking immediately; remaining ids keep their badges.
      status.pendingBookIds = watches.slice(i + 1).map((w) => w.bookId);
      status.currentBookId = watches[i + 1]?.bookId ?? null;
      if (i < watches.length - 1) await gapBeforeNextFetch(LIGHT_META_LIBRARY_GAP_MS);
    }

    status.status = 'completed';
    status.pendingBookIds = [];
    status.currentBookId = null;
    status.finishedAt = new Date().toISOString();
    this.logger.log(
      `[${event}] [end] libraryId=${libraryId} userId=${user.id} total=${status.total} checked=${status.checked} updatesFound=${status.updatesFound} failed=${status.failed} assistNeeded=${status.assistNeeded.length} durationMs=${Date.now() - wallStarted} - library light check completed`,
    );
  }

  /**
   * Light-meta with AO3 429 pause/resume: wait (Retry-After or default), retry same book,
   * then continue the batch. Does not open the AO3 skip-circuit on 429 alone.
   */
  private async checkLightOnlyWithAo3Pause(
    bookId: number,
    user: RequestUser,
    opts: {
      watch: FanficWatch;
      sourceUrl: string | null | undefined;
      queueAutoPull?: boolean;
      isAo3: boolean;
      logContext: { event: string; libraryId?: number; userId?: number };
    },
  ) {
    const maxAttempts = opts.isAo3 ? 1 + LIGHT_META_AO3_429_RETRIES : 1;
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.checkLightOnly(bookId, user, {
          watch: opts.watch,
          sourceUrl: opts.sourceUrl,
          queueAutoPull: opts.queueAutoPull,
        });
      } catch (error) {
        lastError = error;
        if (!opts.isAo3 || !this.isAo3RateLimitedError(error) || attempt >= maxAttempts) throw error;
        const waitMs = ao3LibraryRateLimitWaitMs(this.retryAfterMsFromError(error));
        const libraryBit = opts.logContext.libraryId != null ? ` libraryId=${opts.logContext.libraryId}` : '';
        const userBit = opts.logContext.userId != null ? ` userId=${opts.logContext.userId}` : '';
        this.logger.warn(
          `[${opts.logContext.event}] [start]${libraryBit}${userBit} bookId=${bookId} pauseMs=${waitMs} attempt=${attempt}/${maxAttempts} - AO3 rate-limited; pausing before retry`,
        );
        await sleep(waitMs);
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private isAo3RateLimitedError(error: unknown): boolean {
    if (error instanceof HttpException && error.getStatus() === 429) return true;
    const message = error instanceof Error ? error.message : String(error);
    return /\(429\)|rate-?limit/i.test(message);
  }

  /** Hard AO3 failures that may open the skip-circuit (not 429). */
  private isHardAo3LightFailure(error: unknown): boolean {
    if (this.isAo3RateLimitedError(error)) return false;
    const message = error instanceof Error ? error.message : String(error);
    if (/aborted due to timeout|TimeoutError|The operation was aborted/i.test(message)) return true;
    if (/bot servers are currently overloaded/i.test(message)) return true;
    return false;
  }

  /** AO3 Scan failures where the extension can retry with the user's browser cookies. */
  private isAo3AssistableFailure(error: unknown): boolean {
    if (this.isAo3RateLimitedError(error)) return true;
    if (this.isHardAo3LightFailure(error)) return true;
    const message = error instanceof Error ? error.message : String(error);
    return /ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|fetch failed|network|unreachable|getaddrinfo/i.test(message);
  }

  private retryAfterMsFromError(error: unknown): number | undefined {
    if (!(error instanceof HttpException)) return undefined;
    const body = error.getResponse();
    if (typeof body === 'object' && body && 'retryAfterMs' in body) {
      const value = (body as { retryAfterMs?: unknown }).retryAfterMs;
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
    }
    return undefined;
  }

  /**
   * Nest scheduled detect over all enabled watches (user-scoped rows, batched).
   * Reuses report-update → inbox / badges / auto-pull queue. Nest is source of truth.
   */
  async runScheduledDetect(): Promise<{ checked: number; updatesFound: number; failed: number }> {
    const event = 'fanfic_scrape.detect_schedule_run';
    const wallStarted = Date.now();
    let checked = 0;
    let updatesFound = 0;
    let failed = 0;
    let afterId: number | undefined;
    let batch = 0;

    this.logger.log(`[${event}] [start] batchSize=${FANFIC_DETECT_BATCH_SIZE} - scheduled detect batch loop started`);

    for (;;) {
      const page = await this.fanficWatch.listEnabledForScheduledDetect({ limit: FANFIC_DETECT_BATCH_SIZE, afterId });
      if (page.length === 0) break;
      batch += 1;
      const sorted = [...page].sort((a, b) => sourcePollOrder(a.watch.site) - sourcePollOrder(b.watch.site) || a.watch.bookId - b.watch.bookId);
      afterId = Math.max(...page.map((entry) => entry.watch.id));

      const hasAo3 = sorted.some((entry) => entry.watch.site === 'ao3' || /archiveofourown\.org/i.test(entry.watch.sourceUrl ?? ''));
      if (hasAo3) await this.adapters.warmAo3Connection(LIGHT_META_AO3_WARMUP_TIMEOUT_MS);

      let ao3ConsecutiveFailures = 0;
      let ao3CircuitOpen = false;

      for (let i = 0; i < sorted.length; i++) {
        const { userId, watch } = sorted[i]!;
        const user = systemActorForWatchOwner(userId);
        const isAo3 = watch.site === 'ao3' || /archiveofourown\.org/i.test(watch.sourceUrl ?? '');
        let didNetworkFetch = false;
        const itemStarted = Date.now();

        if (isAo3 && ao3CircuitOpen) {
          failed += 1;
          this.logger.warn(
            `[${event}] [fail] bookId=${watch.bookId} userId=${userId} durationMs=0 errorClass=Ao3CircuitOpen error="skipped after consecutive ao3 hard failures" - scheduled detect item skipped`,
          );
        } else {
          didNetworkFetch = true;
          try {
            const result = await this.checkLightOnlyWithAo3Pause(watch.bookId, user, {
              watch,
              sourceUrl: watch.sourceUrl,
              queueAutoPull: true,
              isAo3,
              logContext: { event, userId },
            });
            checked += 1;
            if (result.updateAvailable) updatesFound += 1;
            if (isAo3) ao3ConsecutiveFailures = 0;
            this.logger.log(
              `[${event}] [end] bookId=${watch.bookId} userId=${userId} updateAvailable=${result.updateAvailable} durationMs=${Date.now() - itemStarted} - scheduled detect item completed`,
            );
          } catch (error) {
            failed += 1;
            if (isAo3 && this.isHardAo3LightFailure(error)) {
              ao3ConsecutiveFailures += 1;
              if (ao3ConsecutiveFailures >= LIGHT_META_AO3_CIRCUIT_FAILURES) ao3CircuitOpen = true;
            } else if (isAo3) {
              ao3ConsecutiveFailures = 0;
            }
            this.logger.warn(
              `[${event}] [fail] bookId=${watch.bookId} userId=${userId} durationMs=${Date.now() - itemStarted} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - scheduled detect item failed`,
            );
          }
        }

        if (didNetworkFetch && i < sorted.length - 1) await gapBeforeNextFetch(LIGHT_META_LIBRARY_GAP_MS);
      }

      if (page.length < FANFIC_DETECT_BATCH_SIZE) break;
    }

    this.logger.log(
      `[${event}] [end] batches=${batch} checked=${checked} updatesFound=${updatesFound} failed=${failed} durationMs=${Date.now() - wallStarted} - scheduled detect batch loop completed`,
    );
    return { checked, updatesFound, failed };
  }

  /**
   * Browser-assisted AO3 light-meta: extension posts navigate/work HTML with user cookies.
   * Nest parses chapter count and runs report-update (library Scan: no auto-pull queue).
   */
  async reportAssistedLightMeta(bookId: number, dto: AssistedLightMetaDto, user: RequestUser) {
    const event = 'fanfic_scrape.assisted_light_meta';
    const startedAt = Date.now();
    const url = dto.url?.trim() ?? '';
    this.logger.log(
      `[${event}] [start] bookId=${bookId} userId=${user.id} url="${sanitizeLogValue(url)}" htmlChars=${dto.html?.length ?? 0} - assisted light meta started`,
    );

    try {
      const watch = await this.fanficWatch.getForBook(bookId, user);
      if (!watch?.enabled) throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);

      if (!url) throw new BadRequestException('URL is required.');
      if (!/archiveofourown\.org/i.test(url)) {
        throw new BadRequestException('Browser-assisted light-meta currently supports Archive of Our Own only.');
      }

      let meta;
      try {
        meta = lightMetaFromAo3Html(dto.html, url);
      } catch (parseError) {
        throw new BadRequestException(parseError instanceof Error ? parseError.message : 'Could not parse AO3 light-meta HTML.');
      }
      if (!meta.chapterCount || meta.chapterCount < 1) {
        throw new BadRequestException('Assisted AO3 HTML did not include a usable chapter count.');
      }

      const result = await this.fanficWatch.reportUpdate(
        bookId,
        user,
        {
          chapterCount: meta.chapterCount,
          wordCount: meta.wordCount,
          updatedAt: toBookOrbitUpdatedAt(meta.updatedAt) ?? undefined,
          site: 'ao3',
          unchanged: !isUpdateAvailable(meta, watch),
        },
        { queueAutoPull: false },
      );

      this.logger.log(
        `[${event}] [end] bookId=${bookId} userId=${user.id} chapterCount=${meta.chapterCount} updateAvailable=${result.updateAvailable} navigateHint="${sanitizeLogValue(ao3NavigateUrl(url))}" durationMs=${Date.now() - startedAt} - assisted light meta completed`,
      );
      return result;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] bookId=${bookId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - assisted light meta failed`,
      );
      throw error;
    }
  }

  /**
   * Light-meta detect only: set update-available flags.
   * Library header checks pass queueAutoPull=false; scheduled detect leaves auto-pull on.
   */
  private async checkLightOnly(bookId: number, user: RequestUser, opts?: { watch?: FanficWatch; sourceUrl?: string; queueAutoPull?: boolean }) {
    const watch = opts?.watch ?? (await this.fanficWatch.getForBook(bookId, user));
    if (!watch?.enabled) throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
    const sourceUrl = (opts?.sourceUrl?.trim() || (await this.fanficWatch.resolveLiveSourceUrl(bookId, user))).trim();
    if (!sourceUrl) throw new BadRequestException('Watch has no source URL.');

    const meta = await this.adapters.fetchLightMeta(sourceUrl);
    return this.fanficWatch.reportUpdate(
      bookId,
      user,
      {
        chapterCount: meta.chapterCount,
        wordCount: meta.wordCount,
        updatedAt: toBookOrbitUpdatedAt(meta.updatedAt) ?? undefined,
        site: meta.source,
        unchanged: !isUpdateAvailable(meta, watch),
      },
      { queueAutoPull: opts?.queueAutoPull === true },
    );
  }

  /** Upload-modal / extension Import from Link: Nest scrapes + EPUB + create/overwrite + Watch. */
  async importFromLink(libraryId: number, dto: ImportFromLinkDto, user: RequestUser) {
    const event = 'fanfic_scrape.import';
    const startedAt = Date.now();
    const url = dto.url?.trim() ?? '';
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} url="${sanitizeLogValue(url)}" - import from link started`);

    if (!url) throw new BadRequestException('URL is required.');
    const { source } = this.adapters.resolveFetchUrl(url);

    try {
      let result;
      if (source === 'ffn') {
        const bundle = await this.resolveFfnWorkBundle(url);
        result = await this.finalizeImportFromSnapshot(libraryId, dto, user, bundle.snapshot, {
          assisted: false,
          epub: bundle.epub,
          epubSource: bundle.epubSource,
        });
      } else {
        const snapshot = await this.adapters.scrapeFullWork(url);
        result = await this.finalizeImportFromSnapshot(libraryId, dto, user, snapshot, { assisted: false });
      }
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} bookId=${result.bookId} overwritten=${result.overwritten} durationMs=${Date.now() - startedAt} - import from link completed`,
      );
      return result;
    } catch (error) {
      this.logger.error(
        `[${event}] [fail] libraryId=${libraryId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - import from link failed`,
      );
      throw error;
    }
  }

  /**
   * Browser-assisted FFN import: extension posts chapter HTML after Nest hits Cloudflare.
   * Nest still builds EPUB + ensures fields + Watch prefs (no EPUB in the extension).
   */
  async importAssisted(libraryId: number, dto: AssistedFanficImportDto, user: RequestUser) {
    const event = 'fanfic_scrape.import_assisted';
    const startedAt = Date.now();
    const url = dto.url?.trim() ?? '';
    this.logger.log(
      `[${event}] [start] libraryId=${libraryId} userId=${user.id} url="${sanitizeLogValue(url)}" chapters=${dto.work?.chapters?.length ?? 0} - assisted import started`,
    );

    if (!url) throw new BadRequestException('URL is required.');
    const snapshot = buildAssistedWorkSnapshot(dto);

    try {
      const result = await this.finalizeImportFromSnapshot(
        libraryId,
        { url, folderId: dto.folderId, enableWatch: dto.enableWatch, autoPull: dto.autoPull },
        user,
        snapshot,
        { assisted: true },
      );
      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} bookId=${result.bookId} overwritten=${result.overwritten} chapters=${snapshot.chapters.length} durationMs=${Date.now() - startedAt} - assisted import completed`,
      );
      return { ...result, assisted: true as const };
    } catch (error) {
      this.logger.error(
        `[${event}] [fail] libraryId=${libraryId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - assisted import failed`,
      );
      throw error;
    }
  }

  /**
   * FFN Import/Pull: prefer FicHub EPUB bodies + Nest FFN page metadata.
   * On FicHub failure, fall back to Nest full scrape → buildEpub (or CF → browser-assist).
   */
  private async resolveFfnWorkBundle(
    url: string,
    onProgress?: ScrapeProgressFn,
  ): Promise<{ snapshot: WorkSnapshot; epub: EpubBuildResult; epubSource: 'fichub' | 'nest' }> {
    const event = 'fanfic_scrape.ffn_bundle';
    const startedAt = Date.now();
    const fetchUrl = canonicalizeFanficUrl(url);
    onProgress?.('Requesting FFN EPUB from FicHub…', 5);
    this.logger.log(`[${event}] [start] url="${sanitizeLogValue(fetchUrl)}" - FFN FicHub+meta resolve started`);

    try {
      const fichub = await this.fichub.downloadEpub(fetchUrl);
      onProgress?.('Fetching FFN story metadata…', 55);

      let snapshot: WorkSnapshot;
      try {
        snapshot = await this.adapters.scrapeFfnMetadataOnly(fetchUrl, onProgress);
        const warnings = [...(snapshot.scrapeWarnings ?? [])];
        warnings.push('Chapter bodies from FicHub EPUB (metadata from FanFiction.net story page).');
        // Prefer Nest chapter count; if FicHub reports more chapters, keep Nest list and note mismatch.
        const fichubChapters = fichub.api.meta?.chapters;
        if (typeof fichubChapters === 'number' && fichubChapters > 0 && fichubChapters !== snapshot.chapters.length) {
          warnings.push(`FicHub chapter count (${fichubChapters}) differs from Nest FFN page (${snapshot.chapters.length}).`);
        }
        if (typeof fichub.api.meta?.words === 'number' && fichub.api.meta.words > 0 && !snapshot.wordCount) {
          snapshot.wordCount = Math.round(fichub.api.meta.words);
        }
        snapshot.scrapeWarnings = warnings;
      } catch (metaError) {
        snapshot = snapshotFromFicHubMeta(fichub.api, fetchUrl);
        const msg = metaError instanceof Error ? metaError.message : String(metaError);
        snapshot.scrapeWarnings = [
          ...(snapshot.scrapeWarnings ?? []),
          `Nest FFN metadata scrape failed (${msg.slice(0, 160)}); used FicHub meta fields with FicHub EPUB.`,
        ];
        this.logger.warn(`[${event}] [start] url="${sanitizeLogValue(fetchUrl)}" metaFallback=fichub - Nest FFN meta failed; using FicHub meta`);
      }

      const epub: EpubBuildResult = {
        buffer: fichub.buffer,
        filename: fichub.filename,
        sizeBytes: fichub.buffer.byteLength,
      };
      this.logger.log(
        `[${event}] [end] url="${sanitizeLogValue(fetchUrl)}" epubSource=fichub chapters=${snapshot.chapters.length} bytes=${epub.sizeBytes} durationMs=${Date.now() - startedAt} - FFN FicHub bundle ready`,
      );
      return { snapshot, epub, epubSource: 'fichub' };
    } catch (fichubError) {
      const fichubMsg = fichubError instanceof Error ? fichubError.message : String(fichubError);
      const fichubCode = fichubError instanceof FicHubError ? fichubError.code : 'upstream';
      this.logger.warn(
        `[${event}] [end] url="${sanitizeLogValue(fetchUrl)}" fichubCode=${fichubCode} error="${sanitizeLogValue(fichubMsg)}" durationMs=${Date.now() - startedAt} - FicHub failed; falling back to Nest FFN scrape`,
      );
      onProgress?.('FicHub unavailable; scraping FFN on Nest…', 10);
      const snapshot = await this.adapters.scrapeFullWork(fetchUrl, onProgress);
      const warnings = [...(snapshot.scrapeWarnings ?? [])];
      warnings.push(`FicHub EPUB unavailable (${fichubCode}: ${fichubMsg.slice(0, 120)}); built EPUB from Nest FFN scrape.`);
      snapshot.scrapeWarnings = warnings;
      onProgress?.('Building EPUB…', 90);
      const epub = await buildEpub(snapshot);
      this.logger.log(
        `[${event}] [end] url="${sanitizeLogValue(fetchUrl)}" epubSource=nest chapters=${snapshot.chapters.length} durationMs=${Date.now() - startedAt} - FFN Nest scrape fallback ready`,
      );
      return { snapshot, epub, epubSource: 'nest' };
    }
  }

  private async finalizeImportFromSnapshot(
    libraryId: number,
    dto: ImportFromLinkDto,
    user: RequestUser,
    snapshot: WorkSnapshot,
    opts: { assisted: boolean; epub?: EpubBuildResult; epubSource?: 'fichub' | 'nest' | 'assisted' },
  ) {
    const library = await this.libraries.findOne(libraryId);
    if (!library) throw new NotFoundException(`Library ${libraryId} not found`);

    const ensured = await this.fields.ensureForLibrary(libraryId, user);
    const epub = opts.epub ?? (await buildEpub(snapshot));
    const mapped = mapWorkToMetadata(snapshot, libraryId, ensured.fields);

    const linkField = ensured.fields.find(
      (f) => !f.archivedAt && f.label.toLowerCase() === LINK_FIELD_LABEL.toLowerCase() && f.type === 'url' && f.enabledLibraryIds.includes(libraryId),
    );

    let existingBookId: number | null = null;
    if (linkField) {
      existingBookId = await this.findBookIdByLink(libraryId, linkField.id, snapshot.sourceUrl, user);
    }

    let bookId: number;
    let overwritten = false;
    const tempDir = await mkdtemp(join(tmpdir(), opts.assisted ? 'bookorbit-fanfic-assisted-' : 'bookorbit-fanfic-import-'));
    try {
      const path = join(tempDir, epub.filename);
      await writeFile(path, epub.buffer);

      if (existingBookId != null && library.organizationMode !== 'book_per_file') {
        await this.books.updateMetadata(existingBookId, { ...mapped.dto, enableFanficWatch: true }, user).catch(() => undefined);
        await this.fanficWatch.upsert(existingBookId, user, {
          enabled: true,
          autoPull: dto.autoPull === true,
          baselineChapterCount: snapshot.chapters.length,
          baselineWordCount: snapshot.wordCount,
          baselineUpdatedAt: toBookOrbitUpdatedAt(snapshot.updatedAt) ?? undefined,
          site: snapshot.source,
        });
        await this.fanficWatch.replaceEpub(existingBookId, user, epub.filename, createReadStream(path), {
          chapterCount: snapshot.chapters.length,
          wordCount: snapshot.wordCount ?? null,
          updatedAt: toBookOrbitUpdatedAt(snapshot.updatedAt) ?? null,
          site: snapshot.source,
        });
        bookId = existingBookId;
        overwritten = true;
      } else {
        if (existingBookId != null && library.organizationMode === 'book_per_file') {
          throw new BadRequestException('Import overwrite by Link requires a book_per_folder library. This library is book_per_file.');
        }
        const uploaded = await this.uploads.upload(libraryId, dto.folderId, epub.filename, createReadStream(path), user);
        bookId = uploaded.bookId;
      }

      const enableWatch = dto.enableWatch !== false;
      await this.books.updateMetadata(bookId, { ...mapped.dto, ...(enableWatch ? { enableFanficWatch: true } : {}) }, user);
      if (enableWatch) {
        await this.fanficWatch.upsert(bookId, user, {
          enabled: true,
          autoPull: dto.autoPull === true,
          baselineChapterCount: snapshot.chapters.length,
          baselineWordCount: snapshot.wordCount,
          baselineUpdatedAt: toBookOrbitUpdatedAt(snapshot.updatedAt) ?? undefined,
          site: snapshot.source,
        });
      }

      return {
        bookId,
        filename: epub.filename,
        overwritten,
        source: snapshot.source,
        sourceUrl: snapshot.sourceUrl,
        warnings: [...ensured.warnings, ...mapped.warnings, ...(snapshot.scrapeWarnings ?? [])],
        fieldsCreated: ensured.created,
      };
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async findBookIdByLink(libraryId: number, fieldId: number, url: string, user: RequestUser): Promise<number | null> {
    const query: BookQuery = {
      filter: {
        type: 'group',
        join: 'AND',
        rules: [{ type: 'rule', field: `custom:${fieldId}`, operator: 'eq', value: url }],
      },
      sort: [{ field: 'title', dir: 'asc' }],
      pagination: { page: 1, size: 5 },
    };
    try {
      const page = await this.books.queryForLibrary(user, libraryId, query);
      return page.items[0]?.id ?? null;
    } catch {
      return null;
    }
  }
}

/** System actor for scheduled detect: owner userId + superuser so library ACL checks pass. */
function systemActorForWatchOwner(userId: number): RequestUser {
  return {
    id: userId,
    username: `fanfic-detect-${userId}`,
    name: 'Fanfic detect',
    email: null,
    active: true,
    isSuperuser: true,
    isDefaultPassword: false,
    tokenVersion: 0,
    settings: {},
    avatarUrl: null,
    provisioningMethod: 'local',
    permissions: [],
    contentFilters: EMPTY_CONTENT_FILTER_RULES,
  };
}
