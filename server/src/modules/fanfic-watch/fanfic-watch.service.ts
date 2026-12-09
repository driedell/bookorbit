import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { NotificationType, type BookCard, type FanficSite, type FanficWatch } from '@bookorbit/types';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';

import { BookChangesService } from '../../common/book-changes/book-changes.service';
import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { CustomMetadataService } from '../custom-metadata/custom-metadata.service';
import { LibraryService } from '../library/library.service';
import { NotificationService } from '../notification/notification.service';
import { AppSettingsService } from '../app-settings/app-settings.service';
import { EpubService } from '../reader/epub/epub.service';
import { GeneratedBookFileService, GeneratedFileError } from '../upload/generated-book-file.service';
import { canonicalizeFanficUrl } from '../fanfic-scrape/sites/canonical-url';
import { buildChapterStartCfi, rescaleProgressPercentage, resolveResumeSpineIndex } from './fanfic-cfi.utils';
import { detectFanficSite, isFanficLinkField } from './fanfic-site.utils';
import type { ReportFanficUpdateDto } from './dto/report-fanfic-update.dto';
import type { UpsertFanficWatchDto } from './dto/upsert-fanfic-watch.dto';
import { FanficWatchRepository, type FanficWatchRow, type NewFanficWatch } from './fanfic-watch.repository';

@Injectable()
export class FanficWatchService {
  private readonly logger = new Logger(FanficWatchService.name);

  constructor(
    private readonly repo: FanficWatchRepository,
    private readonly libraryService: LibraryService,
    private readonly customMetadata: CustomMetadataService,
    private readonly notifications: NotificationService,
    private readonly generatedFiles: GeneratedBookFileService,
    private readonly appSettings: AppSettingsService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly bookChanges?: BookChangesService,
  ) {}

  async getForBook(bookId: number, user: RequestUser): Promise<FanficWatch | null> {
    const placement = await this.requireBook(bookId, user);
    const row = await this.repo.findByUserAndBook(user.id, bookId);
    if (!row) return null;
    return this.toWatch(row, placement);
  }

  async list(
    user: RequestUser,
    filters: {
      enabled?: boolean;
      updateAvailable?: boolean;
      newContentUnread?: boolean;
      pendingPull?: boolean;
      libraryId?: number;
    },
  ) {
    const rows = await this.repo.listForUser(user.id, filters);
    return {
      items: rows.map((row) =>
        this.toWatch(row, {
          bookId: row.bookId,
          libraryId: row.libraryId,
          organizationMode: row.organizationMode,
          title: row.bookTitle,
        }),
      ),
    };
  }

  /** Nest scheduled detect: paginated enabled watches across all users. */
  async listEnabledForScheduledDetect(opts: { limit: number; afterId?: number }): Promise<Array<{ userId: number; watch: FanficWatch }>> {
    const rows = await this.repo.listEnabledForScheduledDetect(opts);
    return rows.map((row) => ({
      userId: row.userId,
      watch: this.toWatch(row, {
        bookId: row.bookId,
        libraryId: row.libraryId,
        organizationMode: row.organizationMode,
        title: row.bookTitle,
      }),
    }));
  }

  /**
   * Chrome extension Send create/overwrite: enable Watch when a Link URL is present.
   * No-ops quietly when Link is missing or the library is book_per_file.
   */
  async enableFromExtensionSend(bookId: number, user: RequestUser, opts?: { autoPull?: boolean }): Promise<FanficWatch | null> {
    const event = 'fanfic_watch.enable_from_send';
    const startedAt = Date.now();
    const autoPull = opts?.autoPull === true;
    try {
      const placement = await this.requireBook(bookId, user);
      if (placement.organizationMode === 'book_per_file') {
        this.logger.log(
          `[${event}] [end] bookId=${bookId} userId=${user.id} skipped=book_per_file durationMs=${Date.now() - startedAt} - extension send watch skipped`,
        );
        return null;
      }
      const linkUrl = await this.resolveLinkUrl(bookId, placement.libraryId);
      if (!linkUrl) {
        this.logger.log(
          `[${event}] [end] bookId=${bookId} userId=${user.id} skipped=no_link durationMs=${Date.now() - startedAt} - extension send watch skipped`,
        );
        return null;
      }
      const watch = await this.upsert(bookId, user, {
        enabled: true,
        autoPull,
        site: detectFanficSite(linkUrl),
      });
      this.logger.log(
        `[${event}] [end] bookId=${bookId} userId=${user.id} watchId=${watch.id} enabled=true autoPull=${autoPull} durationMs=${Date.now() - startedAt} - extension send watch enabled`,
      );
      return watch;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] bookId=${bookId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - extension send watch failed`,
      );
      return null;
    }
  }

  /**
   * After the book's Link custom field is saved: if it changed to a different supported
   * fanfic URL, update every enabled watch's sourceUrl and flag update-available
   * (do not only re-seed baselines on the next light check).
   */
  async syncWatchesFromLinkChange(bookId: number, user: RequestUser): Promise<{ changed: boolean; sourceUrl: string | null }> {
    const event = 'fanfic_watch.link_change';
    const startedAt = Date.now();
    const placement = await this.requireBook(bookId, user);
    const rawLink = await this.resolveLinkUrl(bookId, placement.libraryId);
    if (!rawLink) {
      this.logger.log(`[${event}] [end] bookId=${bookId} changed=false reason=no_link durationMs=${Date.now() - startedAt} - link sync skipped`);
      return { changed: false, sourceUrl: null };
    }

    const site = detectFanficSite(rawLink);
    if (site === 'unknown') {
      this.logger.log(
        `[${event}] [end] bookId=${bookId} changed=false reason=unsupported_url durationMs=${Date.now() - startedAt} - link sync skipped`,
      );
      return { changed: false, sourceUrl: rawLink };
    }

    const nextUrl = canonicalizeFanficUrl(rawLink);
    const watches = await this.repo.listEnabledForBook(bookId);
    if (watches.length === 0) {
      this.logger.log(`[${event}] [end] bookId=${bookId} changed=false reason=no_watch durationMs=${Date.now() - startedAt} - link sync skipped`);
      return { changed: false, sourceUrl: nextUrl };
    }

    const changedWatches = watches.filter((w) => canonicalizeFanficUrl(w.sourceUrl) !== nextUrl);
    if (changedWatches.length === 0) {
      this.logger.log(
        `[${event}] [end] bookId=${bookId} changed=false sourceUrl="${sanitizeLogValue(nextUrl)}" durationMs=${Date.now() - startedAt} - link unchanged`,
      );
      return { changed: false, sourceUrl: nextUrl };
    }

    const now = new Date();
    this.logger.log(
      `[${event}] [start] bookId=${bookId} userId=${user.id} watches=${changedWatches.length} sourceUrl="${sanitizeLogValue(nextUrl)}" - link change sync started`,
    );
    await this.repo.updateEnabledWatchesForBook(bookId, {
      sourceUrl: nextUrl,
      site,
      updateAvailable: true,
      updateAvailableAt: now,
      // Update badge wins over Ready; clear dismiss so Pull is offered for the new Link.
      newContentUnread: false,
      dismissedRemoteChapterCount: null,
    });

    const notifiedUsers = new Set<number>();
    for (const watch of changedWatches) {
      if (notifiedUsers.has(watch.userId)) continue;
      notifiedUsers.add(watch.userId);
      this.bookChanges?.notify({ userId: watch.userId });
      const title = placement.title?.trim() || `Book ${bookId}`;
      await this.notifications.notify({
        type: NotificationType.FanficNewChapters,
        title: `${title}: update available`,
        message: 'Link URL changed. Pull to download the work from the new source.',
        actionUrl: `/books/${bookId}`,
        meta: { bookId, site, sourceUrl: nextUrl, reason: 'link_change' },
        scope: { kind: 'user', userId: watch.userId },
      });
    }

    this.logger.log(
      `[${event}] [end] bookId=${bookId} changed=true watches=${changedWatches.length} sourceUrl="${sanitizeLogValue(nextUrl)}" durationMs=${Date.now() - startedAt} - link change flagged update-available`,
    );
    return { changed: true, sourceUrl: nextUrl };
  }

  /**
   * Prefer the live Link field for Pull/check. Updates the caller's watch.sourceUrl when it drifts.
   */
  async resolveLiveSourceUrl(bookId: number, user: RequestUser): Promise<string> {
    const placement = await this.requireBook(bookId, user);
    const existing = await this.repo.findByUserAndBook(user.id, bookId);
    if (!existing || !existing.enabled) {
      throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
    }
    const rawLink = await this.resolveLinkUrl(bookId, placement.libraryId);
    if (!rawLink) return existing.sourceUrl;
    const site = detectFanficSite(rawLink);
    if (site === 'unknown') return existing.sourceUrl;
    const nextUrl = canonicalizeFanficUrl(rawLink);
    if (canonicalizeFanficUrl(existing.sourceUrl) === nextUrl) return nextUrl;
    await this.repo.update(existing.id, { sourceUrl: nextUrl, site });
    return nextUrl;
  }

  async upsert(bookId: number, user: RequestUser, dto: UpsertFanficWatchDto): Promise<FanficWatch> {
    const event = 'fanfic_watch.upsert';
    const startedAt = Date.now();
    this.logger.log(
      `[${event}] [start] bookId=${bookId} userId=${user.id} enabled=${dto.enabled} autoPull=${dto.autoPull ?? 'omit'} baselineChapterCount=${dto.baselineChapterCount ?? 'omit'} - upsert fanfic watch started`,
    );

    try {
      const placement = await this.requireBook(bookId, user);
      if (placement.organizationMode === 'book_per_file' && dto.enabled) {
        throw new BadRequestException(
          'Fanfic watches require book-per-folder libraries. book_per_file libraries recreate the book on overwrite and cannot preserve reading progress.',
        );
      }

      const linkUrl = await this.resolveLinkUrl(bookId, placement.libraryId);
      if (!linkUrl) {
        throw new BadRequestException('Set a Link custom URL on this book before watching for updates.');
      }

      if (dto.autoPull === true && dto.enabled !== true) {
        throw new BadRequestException('Automatically pull updates requires Watch to be enabled.');
      }

      const site = dto.site ?? detectFanficSite(linkUrl);
      const existing = await this.repo.findByUserAndBook(user.id, bookId);
      let row: FanficWatchRow;

      if (existing) {
        const baselinesTouched = dto.baselineChapterCount !== undefined || dto.baselineUpdatedAt !== undefined || dto.baselineWordCount !== undefined;
        const nextAutoPull = dto.enabled === false ? false : dto.autoPull !== undefined ? dto.autoPull : existing.autoPull;
        const enablingAutoPull = nextAutoPull === true && existing.autoPull !== true;
        // Turning auto-pull on while Update available must enqueue; report-update only auto-queues on advance paths.
        const shouldQueueOnEnableAutoPull =
          enablingAutoPull &&
          existing.updateAvailable === true &&
          !existing.pullRequestedAt &&
          dto.enabled !== false &&
          placement.organizationMode !== 'book_per_file';
        const now = new Date();
        row = await this.repo.update(existing.id, {
          enabled: dto.enabled,
          autoPull: nextAutoPull,
          sourceUrl: linkUrl,
          site,
          ...(dto.baselineChapterCount !== undefined ? { baselineChapterCount: dto.baselineChapterCount } : {}),
          ...(dto.baselineUpdatedAt !== undefined ? { baselineUpdatedAt: dto.baselineUpdatedAt ? new Date(dto.baselineUpdatedAt) : null } : {}),
          ...(dto.baselineWordCount !== undefined ? { baselineWordCount: dto.baselineWordCount } : {}),
          // Baseline reset (e.g. truncated stand-in) must clear a prior Dismiss so the next
          // report-update can surface update-available again for the same remote chapter count.
          ...(baselinesTouched ? { dismissedRemoteChapterCount: null } : {}),
          ...(dto.enabled === false
            ? {
                updateAvailable: false,
                updateAvailableAt: null,
                newContentUnread: false,
                pullRequestedAt: null,
                ...this.clearedPullProgress(),
              }
            : {}),
          ...(shouldQueueOnEnableAutoPull ? this.queuedPullFields(now) : {}),
        });
      } else {
        if (!dto.enabled) {
          throw new BadRequestException('Cannot create a disabled watch; enable watching instead.');
        }
        row = await this.repo.insert({
          userId: user.id,
          bookId,
          enabled: true,
          autoPull: dto.autoPull === true,
          sourceUrl: linkUrl,
          site,
          baselineChapterCount: dto.baselineChapterCount ?? null,
          baselineUpdatedAt: dto.baselineUpdatedAt ? new Date(dto.baselineUpdatedAt) : null,
          baselineWordCount: dto.baselineWordCount ?? null,
        });
      }

      const watch = this.toWatch(row, placement);
      this.logger.log(
        `[${event}] [end] bookId=${bookId} userId=${user.id} watchId=${row.id} enabled=${row.enabled} autoPull=${row.autoPull} durationMs=${Date.now() - startedAt} - upsert fanfic watch completed`,
      );
      return watch;
    } catch (error) {
      this.logger.error(
        `[${event}] [fail] bookId=${bookId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - upsert fanfic watch failed`,
      );
      throw error;
    }
  }

  async reportUpdate(bookId: number, user: RequestUser, dto: ReportFanficUpdateDto, opts?: { queueAutoPull?: boolean }): Promise<FanficWatch> {
    const event = 'fanfic_watch.report_update';
    const startedAt = Date.now();
    const queueAutoPull = opts?.queueAutoPull !== false;
    this.logger.log(
      `[${event}] [start] bookId=${bookId} userId=${user.id} unchanged=${dto.unchanged === true} queueAutoPull=${queueAutoPull} - report fanfic update started`,
    );

    try {
      const placement = await this.requireBook(bookId, user);
      const existing = await this.repo.findByUserAndBook(user.id, bookId);
      if (!existing || !existing.enabled) {
        throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
      }

      const now = new Date();
      const hasBaseline = existing.baselineChapterCount != null || existing.baselineUpdatedAt != null || existing.baselineWordCount != null;

      const remotePatch = {
        ...(dto.site ? { site: dto.site } : {}),
        ...(dto.chapterCount !== undefined ? { remoteChapterCount: dto.chapterCount } : {}),
        ...(dto.updatedAt !== undefined ? { remoteUpdatedAt: dto.updatedAt ? new Date(dto.updatedAt) : null } : {}),
        ...(dto.wordCount !== undefined ? { remoteWordCount: dto.wordCount } : {}),
      };

      // First successful check seeds baselines from remote meta. Never an "update".
      // (Extension sends unchanged=true here; do not leave baselines null forever.)
      if (!hasBaseline) {
        const row = await this.repo.update(existing.id, {
          lastCheckedAt: now,
          ...remotePatch,
          ...(dto.chapterCount !== undefined ? { baselineChapterCount: dto.chapterCount } : {}),
          ...(dto.updatedAt !== undefined ? { baselineUpdatedAt: dto.updatedAt ? new Date(dto.updatedAt) : null } : {}),
          ...(dto.wordCount !== undefined ? { baselineWordCount: dto.wordCount } : {}),
        });
        const watch = this.toWatch(row, placement);
        await this.noteExtensionDetectProgress(bookId, user, watch);
        this.logger.log(
          `[${event}] [end] bookId=${bookId} userId=${user.id} advanced=false seededBaseline=true durationMs=${Date.now() - startedAt} - report fanfic update completed`,
        );
        return watch;
      }

      // Server owns advance detection. Client `unchanged` is advisory only; a baseline PUT
      // that the extension missed must still flag when remote chapters exceed baseline.
      const advanced = this.didAdvance(existing, dto);
      if (!advanced) {
        // Sticky Update available + autoPull must still enqueue if a prior report skipped auto-queue
        // (e.g. queueAutoPull:false library assist, or autoPull turned on after the banner).
        const shouldCatchUpAutoPull = this.shouldAutoQueuePull({
          queueAutoPull,
          autoPull: existing.autoPull,
          pullRequestedAt: existing.pullRequestedAt,
          organizationMode: placement.organizationMode,
          updateSurfaced: existing.updateAvailable === true,
        });
        const row = await this.repo.update(existing.id, {
          lastCheckedAt: now,
          ...remotePatch,
          ...(shouldCatchUpAutoPull ? this.queuedPullFields(now) : {}),
        });
        const watch = this.toWatch(row, placement);
        await this.noteExtensionDetectProgress(bookId, user, watch);
        this.logger.log(
          `[${event}] [end] bookId=${bookId} userId=${user.id} advanced=false autoQueuedPull=${shouldCatchUpAutoPull} durationMs=${Date.now() - startedAt} - report fanfic update completed`,
        );
        return watch;
      }

      const dismissed = this.isDismissed(existing, dto);

      const shouldNotify = !dismissed && !existing.updateAvailable;
      // Do not require shouldNotify: re-reports while updateAvailable is already sticky must still enqueue.
      const shouldAutoQueuePull = this.shouldAutoQueuePull({
        queueAutoPull,
        autoPull: existing.autoPull,
        pullRequestedAt: existing.pullRequestedAt,
        organizationMode: placement.organizationMode,
        updateSurfaced: !dismissed,
      });
      const row = await this.repo.update(existing.id, {
        lastCheckedAt: now,
        ...(dto.site ? { site: dto.site } : {}),
        remoteChapterCount: dto.chapterCount ?? existing.remoteChapterCount,
        remoteUpdatedAt: dto.updatedAt !== undefined ? (dto.updatedAt ? new Date(dto.updatedAt) : null) : existing.remoteUpdatedAt,
        remoteWordCount: dto.wordCount ?? existing.remoteWordCount,
        ...(!dismissed
          ? {
              updateAvailable: true,
              updateAvailableAt: existing.updateAvailableAt ?? now,
              // A newer remote update supersedes unread downloaded content (badge 1 wins).
              newContentUnread: false,
              dismissedRemoteChapterCount: null,
            }
          : {}),
        ...(shouldAutoQueuePull ? this.queuedPullFields(now) : {}),
      });

      if (shouldNotify) {
        const title = placement.title?.trim() || `Book ${bookId}`;
        await this.notifications.notify({
          type: NotificationType.FanficNewChapters,
          title: `${title}: update available`,
          message: this.buildUpdateMessage(dto) ?? 'New chapters on the source site. Pull to download.',
          actionUrl: `/books/${bookId}`,
          meta: {
            bookId,
            chapterCount: dto.chapterCount ?? null,
            wordCount: dto.wordCount ?? null,
            updatedAt: dto.updatedAt ?? null,
            site: dto.site ?? existing.site,
          },
          scope: { kind: 'user', userId: user.id },
        });
      }

      // User-scoped badge flags flipped: library badges re-read without a reload.
      if (shouldNotify || (!dismissed && existing.newContentUnread)) {
        this.bookChanges?.notify({ userId: user.id });
      }

      // Extension owns Pull EPUB gather; Nest only enqueues (pullRequestedAt). Wake/drain is client+extension.

      const watch = this.toWatch(row, placement);
      await this.noteExtensionDetectProgress(bookId, user, watch);
      this.logger.log(
        `[${event}] [end] bookId=${bookId} userId=${user.id} advanced=true notified=${shouldNotify} autoQueuedPull=${shouldAutoQueuePull} clientUnchanged=${dto.unchanged === true} durationMs=${Date.now() - startedAt} - report fanfic update completed`,
      );
      return watch;
    } catch (error) {
      this.logger.error(
        `[${event}] [fail] bookId=${bookId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - report fanfic update failed`,
      );
      throw error;
    }
  }

  /** Advance hybrid library Scan job + detect-queue ack when extension POSTs report-update. */
  private async noteExtensionDetectProgress(bookId: number, user: RequestUser, watch: FanficWatch): Promise<void> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { FanficScrapeService } = require('../fanfic-scrape/fanfic-scrape.service') as {
        FanficScrapeService: new (...args: never[]) => {
          noteDetectResult: (bookId: number, user: RequestUser, opts: { libraryId: number; updateAvailable: boolean }) => Promise<void>;
        };
      };
      const scrape = this.moduleRef.get(FanficScrapeService, { strict: false });
      await scrape?.noteDetectResult(bookId, user, {
        libraryId: watch.libraryId,
        updateAvailable: watch.updateAvailable,
      });
    } catch (error) {
      this.logger.warn(
        `[fanfic_watch.report_update] [fail] bookId=${bookId} userId=${user.id} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - could not advance library Scan progress`,
      );
    }
  }

  async requestPull(bookId: number, user: RequestUser) {
    const placement = await this.requireBook(bookId, user);
    if (placement.organizationMode === 'book_per_file') {
      throw new BadRequestException('Pull update is not supported for book_per_file libraries.');
    }
    const existing = await this.repo.findByUserAndBook(user.id, bookId);
    if (!existing || !existing.enabled) {
      throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
    }
    // Pull always uses the current Link (not a stale watch.sourceUrl snapshot).
    const sourceUrl = await this.resolveLiveSourceUrl(bookId, user);
    const now = new Date();
    const row = await this.repo.update(existing.id, {
      sourceUrl,
      site: detectFanficSite(sourceUrl),
      ...this.queuedPullFields(now),
    });
    const watch = this.toWatch(row, placement);
    // Extension owns Pull scrape/EPUB/replace (FANFIC_PULL_WAKE + pending-pull drain). Nest only enqueues.
    return { watch, sourceUrl: row.sourceUrl, bookId };
  }

  async reportPullProgress(
    bookId: number,
    user: RequestUser,
    dto: {
      stage: string;
      detail?: string | null;
      percent?: number | null;
      current?: number | null;
      total?: number | null;
      mode?: string | null;
    },
  ): Promise<FanficWatch> {
    const placement = await this.requireBook(bookId, user);
    const existing = await this.repo.findByUserAndBook(user.id, bookId);
    if (!existing || !existing.enabled) {
      throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
    }
    if (!existing.pullRequestedAt) {
      throw new BadRequestException('No pull is in progress for this book.');
    }
    const now = new Date();
    const stage = dto.stage.trim();
    // Failed pulls must release pullRequestedAt so the UI is not stuck in Pulling forever.
    if (stage.toLowerCase() === 'error') {
      const row = await this.repo.update(existing.id, {
        pullRequestedAt: null,
        ...this.clearedPullProgress(),
      });
      return this.toWatch(row, placement);
    }
    const row = await this.repo.update(existing.id, {
      pullProgressStage: stage,
      pullProgressDetail: dto.detail?.trim() ? dto.detail.trim().slice(0, 500) : null,
      pullProgressPercent: dto.percent ?? null,
      pullProgressCurrent: dto.current ?? null,
      pullProgressTotal: dto.total ?? null,
      pullProgressMode: dto.mode ?? null,
      pullProgressAt: now,
    });
    return this.toWatch(row, placement);
  }

  async dismiss(bookId: number, user: RequestUser): Promise<FanficWatch> {
    const placement = await this.requireBook(bookId, user);
    const existing = await this.repo.findByUserAndBook(user.id, bookId);
    if (!existing) throw new NotFoundException(`No fanfic watch for book ${bookId}`);
    const row = await this.repo.update(existing.id, {
      updateAvailable: false,
      updateAvailableAt: null,
      pullRequestedAt: null,
      // Prefer remote, then baseline, so word/date-only reports cannot reopen until chapters rise.
      dismissedRemoteChapterCount: existing.remoteChapterCount ?? existing.baselineChapterCount ?? existing.dismissedRemoteChapterCount,
      ...this.clearedPullProgress(),
    });
    if (existing.updateAvailable || existing.pullRequestedAt) {
      this.bookChanges?.notify({ userId: user.id });
    }
    return this.toWatch(row, placement);
  }

  /**
   * Clears the "new content downloaded" badge when the user opens the book in the web reader.
   * Idempotent; no-ops when the flag is already false.
   */
  async clearNewContentUnread(userId: number, bookId: number): Promise<boolean> {
    const existing = await this.repo.findByUserAndBook(userId, bookId);
    if (!existing?.newContentUnread) return false;
    await this.repo.update(existing.id, { newContentUnread: false });
    this.bookChanges?.notify({ userId });
    return true;
  }

  async replaceEpub(
    bookId: number,
    user: RequestUser,
    filename: string,
    fileStream: Readable,
    meta: { chapterCount?: number | null; updatedAt?: string | null; wordCount?: number | null; site?: FanficSite },
  ) {
    const event = 'fanfic_watch.replace';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] bookId=${bookId} userId=${user.id} filename="${sanitizeLogValue(filename)}" - fanfic epub replace started`);

    let tempDir: string | null = null;
    try {
      const placement = await this.requireBook(bookId, user);
      if (placement.organizationMode === 'book_per_file') {
        throw new BadRequestException('In-place EPUB replace requires a book_per_folder library.');
      }
      if (placement.readOnly) {
        throw new ForbiddenException('Library is read-only');
      }

      const existing = await this.repo.findByUserAndBook(user.id, bookId);
      if (!existing || !existing.enabled) {
        throw new NotFoundException(`No enabled fanfic watch for book ${bookId}`);
      }

      const target = await this.repo.findEpubFile(bookId, placement.primaryFileId);
      if (!target) throw new BadRequestException('No EPUB/KEPUB file found to replace on this book.');

      const lower = filename.toLowerCase();
      if (!lower.endsWith('.epub') && !lower.endsWith('.kepub')) {
        throw new BadRequestException('Fanfic replace accepts EPUB or KEPUB files only.');
      }

      const progressRows = await this.repo.findProgressForFile(target.id);
      const requesterProgress = progressRows.find((row) => row.userId === user.id);
      const spineIndex = resolveResumeSpineIndex({
        cfi: requesterProgress?.cfi,
        chapterHref: requesterProgress?.koboLocationSource,
      });
      const oldChapterCount = existing.baselineChapterCount;
      const newChapterCount = meta.chapterCount ?? existing.remoteChapterCount;

      const maxBytes = (await this.appSettings.getMaxUploadSizeMb()) * 1024 * 1024;
      tempDir = await mkdtemp(join(tmpdir(), 'bookorbit-fanfic-'));
      const sourcePath = join(tempDir, `replace-${randomUUID()}.epub`);
      await pipeline(fileStream, createWriteStream(sourcePath));

      let replacedFileId: number;
      try {
        const result = await this.generatedFiles.replaceFile({
          bookId,
          fileId: target.id,
          sourcePath,
          partialKey: randomUUID().slice(0, 36),
          maxBytes,
          user,
        });
        replacedFileId = result.fileId;
        // Same path + fileId after replace; drop parsed spine/ToC so Read does not serve the old book.
        // ModuleRef avoids FanficWatchModule ↔ EpubModule ↔ BookModule circular init.
        try {
          this.moduleRef.get(EpubService, { strict: false }).invalidateCache(target.absolutePath);
        } catch {
          // Reader module unavailable in some unit tests; next mtime/size miss still reparses.
        }
      } catch (error) {
        if (error instanceof GeneratedFileError) {
          throw new BadRequestException(error.message);
        }
        throw error;
      }

      const percentageUpdates = progressRows.map((row) => {
        const rowSpineIndex = resolveResumeSpineIndex({
          cfi: row.cfi,
          chapterHref: row.koboLocationSource,
        });
        const remappedCfi = rowSpineIndex != null ? buildChapterStartCfi(rowSpineIndex) : null;
        const chapterHref =
          rowSpineIndex != null ? `OEBPS/chapters/chapter-${String(rowSpineIndex + 1).padStart(4, '0')}.xhtml` : (row.koboLocationSource ?? null);
        return {
          userId: row.userId,
          percentage: rescaleProgressPercentage({
            oldPercentage: row.percentage,
            spineIndex: rowSpineIndex,
            oldChapterCount,
            newChapterCount,
          }),
          cfi: remappedCfi,
          koboLocationSource: chapterHref,
        };
      });
      await this.repo.clearLocatorsAndSetPercentage(replacedFileId, percentageUpdates);

      const now = new Date();
      const watchPatch: Partial<NewFanficWatch> = {
        updateAvailable: false,
        updateAvailableAt: null,
        // Successful replace: clear Update available, mark downloaded content as unread until Read.
        newContentUnread: true,
        contentDownloadedAt: now,
        pullRequestedAt: null,
        lastPulledAt: now,
        lastCheckedAt: now,
        dismissedRemoteChapterCount: null,
        ...this.clearedPullProgress(),
        baselineChapterCount: newChapterCount ?? existing.baselineChapterCount,
        baselineUpdatedAt:
          meta.updatedAt !== undefined
            ? meta.updatedAt
              ? new Date(meta.updatedAt)
              : null
            : (existing.remoteUpdatedAt ?? existing.baselineUpdatedAt),
        baselineWordCount: meta.wordCount ?? existing.remoteWordCount ?? existing.baselineWordCount,
        remoteChapterCount: newChapterCount ?? existing.remoteChapterCount,
        remoteUpdatedAt: meta.updatedAt !== undefined ? (meta.updatedAt ? new Date(meta.updatedAt) : null) : existing.remoteUpdatedAt,
        remoteWordCount: meta.wordCount ?? existing.remoteWordCount,
        ...(meta.site ? { site: meta.site } : {}),
      };
      // Shared EPUB: every enabled watcher must leave Update and enter Ready together.
      const updatedWatches = await this.repo.updateEnabledWatchesForBook(bookId, watchPatch);
      const row = updatedWatches.find((watchRow) => watchRow.userId === user.id) ?? (await this.repo.update(existing.id, watchPatch));

      const requesterResume = percentageUpdates.find((progressRow) => progressRow.userId === user.id);
      const watch = this.toWatch(row, placement);
      // Replace flips Update → Ready; library badges should refresh without a browser reload.
      const notifiedUsers = new Set<number>();
      for (const watchRow of updatedWatches) {
        if (notifiedUsers.has(watchRow.userId)) continue;
        notifiedUsers.add(watchRow.userId);
        this.bookChanges?.notify({ userId: watchRow.userId });
      }
      if (!notifiedUsers.has(user.id)) {
        this.bookChanges?.notify({ userId: user.id });
      }
      this.logger.log(
        `[${event}] [end] bookId=${bookId} fileId=${replacedFileId} chapterIndex=${spineIndex ?? 'null'} watchersUpdated=${updatedWatches.length} durationMs=${Date.now() - startedAt} - fanfic epub replace completed`,
      );
      return {
        bookId,
        fileId: replacedFileId,
        watch,
        resume: {
          chapterIndex: spineIndex,
          percentage: requesterResume?.percentage ?? null,
          cfi: requesterResume?.cfi ?? null,
        },
      };
    } catch (error) {
      this.logger.error(
        `[${event}] [fail] bookId=${bookId} userId=${user.id} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - fanfic epub replace failed`,
      );
      throw error;
    } finally {
      if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async attachCardFlags(cards: BookCard[], userId: number): Promise<void> {
    const bookIds = cards.map((card) => card.id);
    const flagged = await this.repo.findLibraryBadgeFlags(userId, bookIds);
    for (const card of cards) {
      const flags = flagged.get(card.id);
      if (!flags) continue;
      if (flags.updateAvailable) card.fanficUpdateAvailable = true;
      if (flags.newContentUnread) card.fanficNewContentUnread = true;
    }
  }

  private async requireBook(bookId: number, user: RequestUser) {
    const placement = await this.repo.findBookPlacement(bookId);
    if (!placement) throw new NotFoundException(`Book ${bookId} not found`);
    await this.libraryService.verifyAccess(user, placement.libraryId);
    return placement;
  }

  private async resolveLinkUrl(bookId: number, libraryId: number): Promise<string | null> {
    const values = await this.customMetadata.getBookValues(bookId, libraryId);
    const link = values.find((value) => isFanficLinkField(value) && typeof value.value === 'string' && value.value.trim());
    const raw = typeof link?.value === 'string' ? link.value.trim() : '';
    return raw || null;
  }

  private didAdvance(existing: FanficWatchRow, dto: ReportFanficUpdateDto): boolean {
    if (dto.chapterCount != null) {
      const baseline = existing.baselineChapterCount ?? 0;
      // Baseline-only: never treat recovery from a temporary remote undercount as an advance.
      if (dto.chapterCount > baseline) return true;
    }
    if (dto.wordCount != null) {
      const baseline = existing.baselineWordCount ?? 0;
      if (dto.wordCount > baseline) return true;
    }
    if (dto.updatedAt) {
      const remote = new Date(dto.updatedAt);
      if (!Number.isNaN(remote.getTime())) {
        const baseline = existing.baselineUpdatedAt;
        if (!baseline || remote > baseline) return true;
      }
    }
    return false;
  }

  /**
   * After Dismiss, stay quiet until remote chapter count exceeds the dismissed watermark.
   * Missing chapterCount (word/date-only bumps) must not reopen Update.
   */
  private isDismissed(existing: FanficWatchRow, dto: ReportFanficUpdateDto): boolean {
    if (existing.dismissedRemoteChapterCount == null) return false;
    if (dto.chapterCount == null) return true;
    return dto.chapterCount <= existing.dismissedRemoteChapterCount;
  }

  /**
   * Extension owns EPUB gather: Nest only sets pullRequestedAt for pending-pull drain / FANFIC_PULL_WAKE.
   * `updateSurfaced` is true when Update available is already sticky or this report will set it.
   */
  private shouldAutoQueuePull(opts: {
    queueAutoPull: boolean;
    autoPull: boolean;
    pullRequestedAt: Date | null;
    organizationMode: string;
    updateSurfaced: boolean;
  }): boolean {
    return opts.queueAutoPull && opts.updateSurfaced && opts.autoPull === true && !opts.pullRequestedAt && opts.organizationMode !== 'book_per_file';
  }

  private queuedPullFields(
    now: Date,
  ): Pick<
    NewFanficWatch,
    | 'pullRequestedAt'
    | 'pullProgressStage'
    | 'pullProgressDetail'
    | 'pullProgressPercent'
    | 'pullProgressCurrent'
    | 'pullProgressTotal'
    | 'pullProgressMode'
    | 'pullProgressAt'
  > {
    return {
      pullRequestedAt: now,
      pullProgressStage: 'queued',
      pullProgressDetail: null,
      pullProgressPercent: null,
      pullProgressCurrent: null,
      pullProgressTotal: null,
      // DB check allows null | offscreen | tab only.
      pullProgressMode: null,
      pullProgressAt: now,
    };
  }

  private buildUpdateMessage(dto: ReportFanficUpdateDto): string | undefined {
    const parts: string[] = [];
    if (dto.chapterCount != null) parts.push(`${dto.chapterCount} chapters on site`);
    if (dto.wordCount != null) parts.push(`${dto.wordCount} words`);
    return parts.length > 0 ? parts.join(' · ') : undefined;
  }

  private toWatch(
    row: FanficWatchRow,
    placement: { bookId: number; libraryId: number; organizationMode: string; title?: string | null },
  ): FanficWatch {
    const organizationMode = placement.organizationMode === 'book_per_file' ? 'book_per_file' : 'book_per_folder';
    return {
      id: row.id,
      bookId: row.bookId,
      libraryId: placement.libraryId,
      enabled: row.enabled,
      autoPull: row.autoPull,
      sourceUrl: row.sourceUrl,
      site: row.site as FanficSite,
      bookTitle: placement.title ?? null,
      organizationMode,
      pullUnsupported: organizationMode === 'book_per_file',
      baselineChapterCount: row.baselineChapterCount,
      baselineUpdatedAt: row.baselineUpdatedAt?.toISOString() ?? null,
      baselineWordCount: row.baselineWordCount,
      remoteChapterCount: row.remoteChapterCount,
      remoteUpdatedAt: row.remoteUpdatedAt?.toISOString() ?? null,
      remoteWordCount: row.remoteWordCount,
      updateAvailable: row.updateAvailable,
      updateAvailableAt: row.updateAvailableAt?.toISOString() ?? null,
      newContentUnread: row.newContentUnread,
      contentDownloadedAt: row.contentDownloadedAt?.toISOString() ?? null,
      lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
      pullRequestedAt: row.pullRequestedAt?.toISOString() ?? null,
      lastPulledAt: row.lastPulledAt?.toISOString() ?? null,
      pullProgress: this.toPullProgress(row),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toPullProgress(row: FanficWatchRow): FanficWatch['pullProgress'] {
    if (!row.pullRequestedAt || !row.pullProgressStage || !row.pullProgressAt) return null;
    return {
      stage: row.pullProgressStage,
      detail: row.pullProgressDetail,
      percent: row.pullProgressPercent,
      current: row.pullProgressCurrent,
      total: row.pullProgressTotal,
      mode: row.pullProgressMode,
      updatedAt: row.pullProgressAt.toISOString(),
    };
  }

  private clearedPullProgress(): Pick<
    NewFanficWatch,
    | 'pullProgressStage'
    | 'pullProgressDetail'
    | 'pullProgressPercent'
    | 'pullProgressCurrent'
    | 'pullProgressTotal'
    | 'pullProgressMode'
    | 'pullProgressAt'
  > {
    return {
      pullProgressStage: null,
      pullProgressDetail: null,
      pullProgressPercent: null,
      pullProgressCurrent: null,
      pullProgressTotal: null,
      pullProgressMode: null,
      pullProgressAt: null,
    };
  }
}
