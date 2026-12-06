import { BadRequestException, Inject, Injectable, Logger, NotFoundException, forwardRef } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BookQuery } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { BookService } from '../book/book.service';
import { FanficWatchService } from '../fanfic-watch/fanfic-watch.service';
import { LibraryService } from '../library/library.service';
import { UploadService } from '../upload/upload.service';
import { buildEpub } from './epub/builder';
import { FanficFieldsService } from './fanfic-fields.service';
import { FanficSiteAdapterService } from './fanfic-site-adapter.service';
import { LINK_FIELD_LABEL } from './metadata/desired-fields';
import { mapWorkToMetadata } from './metadata/map-work';
import { isUpdateAvailable, toBookOrbitUpdatedAt } from './update/compare';
import { gapBeforeNextFetch, sourcePollOrder } from './update/politeness';

export interface ImportFromLinkDto {
  url: string;
  folderId?: number;
  enableWatch?: boolean;
  autoPull?: boolean;
}

export interface LibraryFanficCheckResult {
  libraryId: number;
  total: number;
  checked: number;
  updatesFound: number;
  failed: number;
  failures: Array<{ bookId: number; error: string }>;
}

@Injectable()
export class FanficScrapeService {
  private readonly logger = new Logger(FanficScrapeService.name);
  private readonly pullInFlight = new Set<string>();
  private readonly libraryCheckInFlight = new Set<string>();

  constructor(
    private readonly adapters: FanficSiteAdapterService,
    private readonly fields: FanficFieldsService,
    private readonly uploads: UploadService,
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
    const sourceUrl = watch.sourceUrl;
    if (!sourceUrl) throw new BadRequestException('Watch has no source URL.');

    try {
      await this.fanficWatch.reportPullProgress(bookId, user, { stage: 'scrape', detail: 'Fetching from source…', percent: 2 });

      const snapshot = await this.adapters.scrapeFullWork(sourceUrl, (detail, percent, current, total) => {
        void this.fanficWatch
          .reportPullProgress(bookId, user, {
            stage: 'scrape',
            detail,
            percent: percent ?? null,
            current: current ?? null,
            total: total ?? null,
          })
          .catch(() => undefined);
      });

      await this.fanficWatch.reportPullProgress(bookId, user, { stage: 'epub', detail: 'Building EPUB…', percent: 90 });
      const epub = await buildEpub(snapshot);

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
    if (!watch.sourceUrl) throw new BadRequestException('Watch has no source URL.');

    const meta = await this.adapters.fetchLightMeta(watch.sourceUrl);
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

  /**
   * Library header “Check for updates”: light-meta only for every enabled Watch+Link.
   * Flags update-available; never queues or runs Pull / EPUB download (even if auto-pull is on).
   */
  async checkLibrary(libraryId: number, user: RequestUser): Promise<LibraryFanficCheckResult> {
    const event = 'fanfic_scrape.check_library';
    const startedAt = Date.now();
    const lockKey = `${user.id}:${libraryId}`;
    if (this.libraryCheckInFlight.has(lockKey)) {
      throw new BadRequestException('A fanfic update check is already running for this library.');
    }

    const library = await this.libraries.findOne(libraryId);
    if (!library) throw new NotFoundException(`Library ${libraryId} not found`);

    this.libraryCheckInFlight.add(lockKey);
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} - library light check started`);

    try {
      const { items } = await this.fanficWatch.list(user, { enabled: true, libraryId });
      const watches = items
        .filter((w) => Boolean(w.sourceUrl?.trim()))
        .sort((a, b) => sourcePollOrder(a.site) - sourcePollOrder(b.site) || a.bookId - b.bookId);

      let checked = 0;
      let updatesFound = 0;
      let failed = 0;
      const failures: Array<{ bookId: number; error: string }> = [];

      for (let i = 0; i < watches.length; i++) {
        const watch = watches[i]!;
        try {
          const result = await this.checkLightOnly(watch.bookId, user);
          checked += 1;
          if (result.updateAvailable) updatesFound += 1;
        } catch (error) {
          failed += 1;
          if (failures.length < 10) {
            failures.push({
              bookId: watch.bookId,
              error: (error instanceof Error ? error.message : String(error)).slice(0, 200),
            });
          }
          this.logger.warn(
            `[${event}] [fail] libraryId=${libraryId} bookId=${watch.bookId} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - library light check item failed`,
          );
        }
        if (i < watches.length - 1) await gapBeforeNextFetch();
      }

      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} userId=${user.id} total=${watches.length} checked=${checked} updatesFound=${updatesFound} failed=${failed} durationMs=${Date.now() - startedAt} - library light check completed`,
      );
      return { libraryId, total: watches.length, checked, updatesFound, failed, failures };
    } finally {
      this.libraryCheckInFlight.delete(lockKey);
    }
  }

  /** Light-meta detect only: set update-available flags; never queue Nest Pull. */
  private async checkLightOnly(bookId: number, user: RequestUser) {
    const watch = await this.fanficWatch.getForBook(bookId, user);
    if (!watch?.enabled) throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
    if (!watch.sourceUrl) throw new BadRequestException('Watch has no source URL.');

    const meta = await this.adapters.fetchLightMeta(watch.sourceUrl);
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
      { queueAutoPull: false },
    );
  }

  /** Upload-modal Import from Link: scrape + EPUB + create/overwrite + Link + optional Watch. */
  async importFromLink(libraryId: number, dto: ImportFromLinkDto, user: RequestUser) {
    const event = 'fanfic_scrape.import';
    const startedAt = Date.now();
    const url = dto.url?.trim() ?? '';
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} url="${sanitizeLogValue(url)}" - import from link started`);

    if (!url) throw new BadRequestException('URL is required.');
    this.adapters.requireSupportedSource(url);

    const library = await this.libraries.findOne(libraryId);
    if (!library) throw new NotFoundException(`Library ${libraryId} not found`);

    const ensured = await this.fields.ensureForLibrary(libraryId, user);
    const snapshot = await this.adapters.scrapeFullWork(url);
    const epub = await buildEpub(snapshot);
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
    const tempDir = await mkdtemp(join(tmpdir(), 'bookorbit-fanfic-import-'));
    try {
      const path = join(tempDir, epub.filename);
      await writeFile(path, epub.buffer);

      if (existingBookId != null && library.organizationMode !== 'book_per_file') {
        // In-place replace requires an enabled watch — create/enable then replace.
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
          // Delete+recreate is extension behavior; for Nest import require book_per_folder or refuse.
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

      this.logger.log(
        `[${event}] [end] libraryId=${libraryId} bookId=${bookId} overwritten=${overwritten} durationMs=${Date.now() - startedAt} - import from link completed`,
      );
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
