import { BadRequestException, Inject, Injectable, Logger, NotFoundException, forwardRef } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { type BookQuery, type FanficDetectClaimResponse, type FanficSite, type LibraryFanficCheckStatus } from '@bookorbit/types';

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
import type { ClaimFanficDetectDto } from './dto/claim-fanfic-detect.dto';
import type { CompleteFanficDetectDto } from './dto/complete-fanfic-detect.dto';
import type { ImportFromLinkDto } from './dto/import-from-link.dto';
import type { ProgressFanficDetectDto } from './dto/progress-fanfic-detect.dto';
import { buildEpub, type EpubBuildResult } from './epub/builder';
import {
  FANFIC_DETECT_BATCH_SIZE,
  FANFIC_DETECT_CLAIM_BATCH_SIZE,
  FANFIC_DETECT_CLAIM_LEASE_MAX_S,
  FANFIC_DETECT_CLAIM_LEASE_MIN_S,
  FANFIC_DETECT_CLAIM_LEASE_MS,
  FANFIC_LIBRARY_SCAN_TIMEOUT_MS,
} from './fanfic-detect.schedule';
import { FanficDetectQueueRepository } from './fanfic-detect-queue.repository';
import { FanficFieldsService } from './fanfic-fields.service';
import { FanficSiteAdapterService } from './fanfic-site-adapter.service';
import { FicHubClient } from './fichub/fichub.client';
import { FicHubError } from './fichub/fichub.types';
import { snapshotFromFicHubMeta } from './fichub/snapshot-from-fichub';
import { LINK_FIELD_LABEL } from './metadata/desired-fields';
import { mapWorkToMetadata } from './metadata/map-work';
import { canonicalizeFanficUrl } from './sites/canonical-url';
import type { ScrapeProgressFn } from './sites/scrape-progress';
import type { WorkSnapshot } from './sites/types';
import { lightMetaFromAo3Html } from './update/ao3-light-html';
import { isUpdateAvailable, toBookOrbitUpdatedAt } from './update/compare';
import { sourcePollOrder } from './update/politeness';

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
    waitingForExtension: false,
  };
}

@Injectable()
export class FanficScrapeService {
  private readonly logger = new Logger(FanficScrapeService.name);
  private readonly pullInFlight = new Set<string>();
  /** In-memory library light-check jobs keyed by `userId:libraryId`. */
  private readonly libraryChecks = new Map<string, LibraryFanficCheckStatus>();
  private readonly libraryCheckTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly adapters: FanficSiteAdapterService,
    private readonly fields: FanficFieldsService,
    private readonly uploads: UploadService,
    private readonly fichub: FicHubClient,
    private readonly detectQueue: FanficDetectQueueRepository,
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
   * Library header “Scan FanFics”: enqueue watches for extension light-meta (claim queue),
   * track an in-memory job, and wait for report-update / complete / progress.
   * Nest does not scrape site light-meta on this path. Never queues Pull/EPUB here.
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
      status: watches.length === 0 ? 'completed' : 'running',
      total: watches.length,
      checked: 0,
      updatesFound: 0,
      failed: 0,
      pendingBookIds: [...pendingBookIds],
      currentBookId: pendingBookIds[0] ?? null,
      startedAt,
      finishedAt: watches.length === 0 ? startedAt : null,
      failures: [],
      assistNeeded: [],
      waitingForExtension: watches.length > 0,
    };
    this.libraryChecks.set(lockKey, status);

    const event = 'fanfic_scrape.check_library';
    const wallStarted = Date.now();
    this.logger.log(
      `[${event}] [start] libraryId=${libraryId} userId=${user.id} total=${watches.length} mode=extension - library Scan FanFics started (extension light-meta)`,
    );

    let enqueued = 0;
    for (const watch of watches) {
      await this.detectQueue.upsertPending({
        userId: user.id,
        watchId: watch.id,
        bookId: watch.bookId,
        libraryId: watch.libraryId,
        sourceUrl: watch.sourceUrl.trim(),
        site: watch.site,
        reason: 'manual_scan',
      });
      enqueued += 1;
    }

    if (watches.length > 0) this.armLibraryCheckTimeout(lockKey, libraryId, user.id);

    this.logger.log(
      `[${event}] [end] libraryId=${libraryId} userId=${user.id} total=${watches.length} enqueued=${enqueued} waitingForExtension=${status.waitingForExtension} durationMs=${Date.now() - wallStarted} - library Scan FanFics enqueued for extension`,
    );
    return status;
  }

  /** Extension posts optional Checking progress while light-meta runs. */
  applyDetectProgress(user: RequestUser, dto: ProgressFanficDetectDto): LibraryFanficCheckStatus {
    if (dto.libraryId == null) {
      return idleLibraryCheckStatus(0);
    }
    const lockKey = `${user.id}:${dto.libraryId}`;
    const status = this.libraryChecks.get(lockKey);
    if (!status || status.status !== 'running') {
      return status ?? idleLibraryCheckStatus(dto.libraryId);
    }

    if (Array.isArray(dto.pendingBookIds)) {
      status.pendingBookIds = dto.pendingBookIds.filter((id) => Number.isFinite(id) && id > 0).map((id) => Math.trunc(id));
    }
    if (dto.currentBookId !== undefined) {
      status.currentBookId = dto.currentBookId == null ? null : Math.trunc(dto.currentBookId);
    } else if (status.pendingBookIds.length > 0) {
      status.currentBookId = status.pendingBookIds[0] ?? null;
    }
    if (typeof dto.checked === 'number') status.checked = dto.checked;
    if (typeof dto.updatesFound === 'number') status.updatesFound = dto.updatesFound;
    if (typeof dto.failed === 'number') status.failed = dto.failed;
    status.waitingForExtension = false;
    return status;
  }

  /**
   * Called after report-update lands for a watched book: advance the library Scan job
   * and mark any active detect-queue row completed.
   */
  async noteDetectResult(
    bookId: number,
    user: RequestUser,
    opts: { libraryId: number; updateAvailable: boolean; failed?: boolean; error?: string },
  ): Promise<void> {
    await this.completeActiveQueueForBook(user.id, bookId, {
      ok: opts.failed !== true,
      error: opts.error ?? null,
    });

    const lockKey = `${user.id}:${opts.libraryId}`;
    const status = this.libraryChecks.get(lockKey);
    if (!status || status.status !== 'running') return;

    const wasPending = status.pendingBookIds.includes(bookId);
    if (!wasPending) return;

    status.pendingBookIds = status.pendingBookIds.filter((id) => id !== bookId);
    status.waitingForExtension = false;
    if (opts.failed) {
      status.failed += 1;
      if (status.failures.length < 10) {
        status.failures.push({ bookId, error: (opts.error ?? 'Needs browser assist').slice(0, 200) });
      }
    } else {
      status.checked += 1;
      if (opts.updateAvailable) status.updatesFound += 1;
    }
    status.currentBookId = status.pendingBookIds[0] ?? null;

    if (status.pendingBookIds.length === 0) {
      this.finishLibraryCheck(lockKey, status);
    }
  }

  async claimDetectBatch(user: RequestUser, dto: ClaimFanficDetectDto): Promise<FanficDetectClaimResponse> {
    const event = 'fanfic_scrape.detect_claim';
    const startedAt = Date.now();
    const limit = Math.max(1, Math.min(dto.limit ?? FANFIC_DETECT_CLAIM_BATCH_SIZE, FANFIC_DETECT_CLAIM_BATCH_SIZE));
    const leaseSeconds = Math.max(
      FANFIC_DETECT_CLAIM_LEASE_MIN_S,
      Math.min(dto.leaseSeconds ?? Math.round(FANFIC_DETECT_CLAIM_LEASE_MS / 1000), FANFIC_DETECT_CLAIM_LEASE_MAX_S),
    );
    const leaseExpiresAt = new Date(Date.now() + leaseSeconds * 1000);
    const claimToken = randomUUID().replace(/-/g, '');

    this.logger.log(
      `[${event}] [start] userId=${user.id} limit=${limit} libraryId=${dto.libraryId ?? 'all'} leaseSeconds=${leaseSeconds} - detect claim started`,
    );

    await this.detectQueue.releaseExpiredLeases();
    const rows = await this.detectQueue.claimBatch({
      userId: user.id,
      limit,
      libraryId: dto.libraryId,
      claimToken,
      leaseExpiresAt,
    });

    // Mark matching library Scan jobs as no longer idle-waiting once a claim lands.
    for (const row of rows) {
      const lockKey = `${user.id}:${row.libraryId}`;
      const status = this.libraryChecks.get(lockKey);
      if (status?.status === 'running') status.waitingForExtension = false;
    }

    this.logger.log(`[${event}] [end] userId=${user.id} claimed=${rows.length} durationMs=${Date.now() - startedAt} - detect claim completed`);

    return {
      leaseExpiresAt: rows.length > 0 ? leaseExpiresAt.toISOString() : null,
      items: rows.map((row) => ({
        claimId: row.id,
        watchId: row.watchId,
        bookId: row.bookId,
        libraryId: row.libraryId,
        sourceUrl: row.sourceUrl,
        site: row.site as FanficSite,
        reason: row.reason === 'manual_scan' ? 'manual_scan' : 'scheduled',
        leaseExpiresAt: (row.leaseExpiresAt ?? leaseExpiresAt).toISOString(),
      })),
    };
  }

  async completeDetectClaim(user: RequestUser, dto: CompleteFanficDetectDto) {
    if (dto.claimId == null && dto.bookId == null) {
      throw new BadRequestException('claimId or bookId is required.');
    }
    const ok = dto.ok !== false;
    const error = dto.error?.trim() || null;

    let row =
      dto.claimId != null ? await this.detectQueue.findById(dto.claimId) : await this.detectQueue.findActiveByUserAndBook(user.id, dto.bookId!);

    if (!row || row.userId !== user.id) {
      // Idempotent ack after report-update already closed the row.
      if (ok && dto.bookId != null) {
        return { claimId: dto.claimId ?? null, bookId: dto.bookId, status: 'completed' as const };
      }
      throw new NotFoundException('Detect claim not found.');
    }

    // Already terminal (e.g. report-update acked first): treat as success/no-op.
    if (row.status === 'completed' || row.status === 'failed') {
      return { claimId: row.id, bookId: row.bookId, status: row.status };
    }

    row = (await this.detectQueue.markTerminal(row.id, user.id, {
      status: ok ? 'completed' : 'failed',
      lastError: ok ? null : (error ?? 'Detect failed'),
    }))!;

    if (!ok) {
      // Failures need an explicit complete: report-update is not sent.
      await this.noteDetectResult(row.bookId, user, {
        libraryId: row.libraryId,
        updateAvailable: false,
        failed: true,
        error: error ?? 'Needs browser assist',
      });
    }
    // Success path: library job advances when report-update lands (preferred).

    return { claimId: row.id, bookId: row.bookId, status: row.status };
  }

  private async completeActiveQueueForBook(userId: number, bookId: number, opts: { ok: boolean; error?: string | null }): Promise<void> {
    const active = await this.detectQueue.findActiveByUserAndBook(userId, bookId);
    if (!active) return;
    await this.detectQueue.markTerminal(active.id, userId, {
      status: opts.ok ? 'completed' : 'failed',
      lastError: opts.ok ? null : (opts.error ?? 'Detect failed'),
    });
  }

  private armLibraryCheckTimeout(lockKey: string, libraryId: number, userId: number): void {
    const existing = this.libraryCheckTimeouts.get(lockKey);
    if (existing) clearTimeout(existing);
    const handle = setTimeout(() => {
      this.libraryCheckTimeouts.delete(lockKey);
      const status = this.libraryChecks.get(lockKey);
      if (!status || status.status !== 'running') return;
      const pending = [...status.pendingBookIds];
      for (const bookId of pending) {
        status.pendingBookIds = status.pendingBookIds.filter((id) => id !== bookId);
        status.failed += 1;
        if (status.failures.length < 10) {
          status.failures.push({ bookId, error: 'Needs browser assist (Scan timed out waiting for extension)' });
        }
      }
      status.waitingForExtension = pending.length > 0;
      this.finishLibraryCheck(lockKey, status);
      this.logger.warn(
        `[fanfic_scrape.check_library] [fail] libraryId=${libraryId} userId=${userId} pendingTimedOut=${pending.length} - library Scan timed out waiting for extension`,
      );
    }, FANFIC_LIBRARY_SCAN_TIMEOUT_MS);
    this.libraryCheckTimeouts.set(lockKey, handle);
  }

  private finishLibraryCheck(lockKey: string, status: LibraryFanficCheckStatus): void {
    const timeout = this.libraryCheckTimeouts.get(lockKey);
    if (timeout) {
      clearTimeout(timeout);
      this.libraryCheckTimeouts.delete(lockKey);
    }
    status.status = 'completed';
    status.pendingBookIds = [];
    status.currentBookId = null;
    status.finishedAt = new Date().toISOString();
    status.waitingForExtension = false;
    this.logger.log(
      `[fanfic_scrape.check_library] [end] libraryId=${status.libraryId} total=${status.total} checked=${status.checked} updatesFound=${status.updatesFound} failed=${status.failed} - library Scan FanFics completed`,
    );
  }

  /**
   * Scheduled detect: enqueue due watches into the deferred claim queue for paired extensions.
   * Nest does not scrape AO3/FFN/Wattpad light-meta on this path (claim + report-update instead).
   */
  async runScheduledDetect(): Promise<{ checked: number; updatesFound: number; failed: number; enqueued: number }> {
    const event = 'fanfic_scrape.detect_schedule_run';
    const wallStarted = Date.now();
    let enqueued = 0;
    let afterId: number | undefined;
    let batch = 0;

    this.logger.log(`[${event}] [start] batchSize=${FANFIC_DETECT_BATCH_SIZE} mode=claim_queue - scheduled detect enqueue started`);

    await this.detectQueue.releaseExpiredLeases();

    for (;;) {
      const page = await this.fanficWatch.listEnabledForScheduledDetect({ limit: FANFIC_DETECT_BATCH_SIZE, afterId });
      if (page.length === 0) break;
      batch += 1;
      afterId = Math.max(...page.map((entry) => entry.watch.id));

      for (const { userId, watch } of page) {
        const sourceUrl = watch.sourceUrl?.trim() ?? '';
        if (!sourceUrl) continue;
        await this.detectQueue.upsertPending({
          userId,
          watchId: watch.id,
          bookId: watch.bookId,
          libraryId: watch.libraryId,
          sourceUrl,
          site: watch.site,
          reason: 'scheduled',
        });
        enqueued += 1;
      }

      if (page.length < FANFIC_DETECT_BATCH_SIZE) break;
    }

    this.logger.log(
      `[${event}] [end] batches=${batch} enqueued=${enqueued} checked=0 updatesFound=0 failed=0 durationMs=${Date.now() - wallStarted} - scheduled detect enqueue completed`,
    );
    // checked/updatesFound/failed stay 0 until extensions claim + report-update.
    return { checked: 0, updatesFound: 0, failed: 0, enqueued };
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
