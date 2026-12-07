import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { bookFiles, bookMetadata, books, fanficWatches, libraries, readingProgress } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type FanficWatchRow = typeof fanficWatches.$inferSelect;
export type NewFanficWatch = typeof fanficWatches.$inferInsert;

@Injectable()
export class FanficWatchRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findByUserAndBook(userId: number, bookId: number) {
    return this.db.query.fanficWatches.findFirst({
      where: and(eq(fanficWatches.userId, userId), eq(fanficWatches.bookId, bookId)),
    });
  }

  listEnabledForBook(bookId: number) {
    return this.db.query.fanficWatches.findMany({
      where: and(eq(fanficWatches.bookId, bookId), eq(fanficWatches.enabled, true)),
    });
  }

  /**
   * Scheduled Nest detect: enabled watches with a source URL, ordered for polite host pacing.
   * Cursor pagination by id keeps memory bounded for large personal libraries.
   */
  async listEnabledForScheduledDetect(opts: { limit: number; afterId?: number }): Promise<
    Array<
      FanficWatchRow & {
        libraryId: number;
        organizationMode: string;
        bookTitle: string | null;
      }
    >
  > {
    const limit = Math.max(1, Math.min(opts.limit, 500));
    const predicates = [eq(fanficWatches.enabled, true), sql`length(trim(${fanficWatches.sourceUrl})) > 0`];
    if (opts.afterId != null) predicates.push(sql`${fanficWatches.id} > ${opts.afterId}`);

    return this.db
      .select({
        id: fanficWatches.id,
        userId: fanficWatches.userId,
        bookId: fanficWatches.bookId,
        enabled: fanficWatches.enabled,
        autoPull: fanficWatches.autoPull,
        sourceUrl: fanficWatches.sourceUrl,
        site: fanficWatches.site,
        baselineChapterCount: fanficWatches.baselineChapterCount,
        baselineUpdatedAt: fanficWatches.baselineUpdatedAt,
        baselineWordCount: fanficWatches.baselineWordCount,
        remoteChapterCount: fanficWatches.remoteChapterCount,
        remoteUpdatedAt: fanficWatches.remoteUpdatedAt,
        remoteWordCount: fanficWatches.remoteWordCount,
        updateAvailable: fanficWatches.updateAvailable,
        updateAvailableAt: fanficWatches.updateAvailableAt,
        newContentUnread: fanficWatches.newContentUnread,
        contentDownloadedAt: fanficWatches.contentDownloadedAt,
        dismissedRemoteChapterCount: fanficWatches.dismissedRemoteChapterCount,
        lastCheckedAt: fanficWatches.lastCheckedAt,
        pullRequestedAt: fanficWatches.pullRequestedAt,
        lastPulledAt: fanficWatches.lastPulledAt,
        pullProgressStage: fanficWatches.pullProgressStage,
        pullProgressDetail: fanficWatches.pullProgressDetail,
        pullProgressPercent: fanficWatches.pullProgressPercent,
        pullProgressCurrent: fanficWatches.pullProgressCurrent,
        pullProgressTotal: fanficWatches.pullProgressTotal,
        pullProgressMode: fanficWatches.pullProgressMode,
        pullProgressAt: fanficWatches.pullProgressAt,
        createdAt: fanficWatches.createdAt,
        updatedAt: fanficWatches.updatedAt,
        libraryId: books.libraryId,
        organizationMode: libraries.organizationMode,
        bookTitle: bookMetadata.title,
      })
      .from(fanficWatches)
      .innerJoin(books, eq(books.id, fanficWatches.bookId))
      .innerJoin(libraries, eq(libraries.id, books.libraryId))
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(and(...predicates)!)
      .orderBy(asc(fanficWatches.id))
      .limit(limit);
  }

  async listForUser(
    userId: number,
    filters: {
      enabled?: boolean;
      updateAvailable?: boolean;
      newContentUnread?: boolean;
      pendingPull?: boolean;
      libraryId?: number;
    },
  ): Promise<
    Array<
      FanficWatchRow & {
        libraryId: number;
        organizationMode: string;
        bookTitle: string | null;
      }
    >
  > {
    const predicates = [eq(fanficWatches.userId, userId)];
    if (filters.enabled !== undefined) predicates.push(eq(fanficWatches.enabled, filters.enabled));
    if (filters.updateAvailable !== undefined) predicates.push(eq(fanficWatches.updateAvailable, filters.updateAvailable));
    if (filters.newContentUnread !== undefined) predicates.push(eq(fanficWatches.newContentUnread, filters.newContentUnread));
    if (filters.pendingPull === true) predicates.push(isNotNull(fanficWatches.pullRequestedAt));
    if (filters.libraryId !== undefined) predicates.push(eq(books.libraryId, filters.libraryId));

    return this.db
      .select({
        id: fanficWatches.id,
        userId: fanficWatches.userId,
        bookId: fanficWatches.bookId,
        enabled: fanficWatches.enabled,
        autoPull: fanficWatches.autoPull,
        sourceUrl: fanficWatches.sourceUrl,
        site: fanficWatches.site,
        baselineChapterCount: fanficWatches.baselineChapterCount,
        baselineUpdatedAt: fanficWatches.baselineUpdatedAt,
        baselineWordCount: fanficWatches.baselineWordCount,
        remoteChapterCount: fanficWatches.remoteChapterCount,
        remoteUpdatedAt: fanficWatches.remoteUpdatedAt,
        remoteWordCount: fanficWatches.remoteWordCount,
        updateAvailable: fanficWatches.updateAvailable,
        updateAvailableAt: fanficWatches.updateAvailableAt,
        newContentUnread: fanficWatches.newContentUnread,
        contentDownloadedAt: fanficWatches.contentDownloadedAt,
        dismissedRemoteChapterCount: fanficWatches.dismissedRemoteChapterCount,
        lastCheckedAt: fanficWatches.lastCheckedAt,
        pullRequestedAt: fanficWatches.pullRequestedAt,
        lastPulledAt: fanficWatches.lastPulledAt,
        pullProgressStage: fanficWatches.pullProgressStage,
        pullProgressDetail: fanficWatches.pullProgressDetail,
        pullProgressPercent: fanficWatches.pullProgressPercent,
        pullProgressCurrent: fanficWatches.pullProgressCurrent,
        pullProgressTotal: fanficWatches.pullProgressTotal,
        pullProgressMode: fanficWatches.pullProgressMode,
        pullProgressAt: fanficWatches.pullProgressAt,
        createdAt: fanficWatches.createdAt,
        updatedAt: fanficWatches.updatedAt,
        libraryId: books.libraryId,
        organizationMode: libraries.organizationMode,
        bookTitle: bookMetadata.title,
      })
      .from(fanficWatches)
      .innerJoin(books, eq(books.id, fanficWatches.bookId))
      .innerJoin(libraries, eq(libraries.id, books.libraryId))
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(and(...predicates)!);
  }

  async findLibraryBadgeFlags(userId: number, bookIds: number[]): Promise<Map<number, { updateAvailable: boolean; newContentUnread: boolean }>> {
    const flags = new Map<number, { updateAvailable: boolean; newContentUnread: boolean }>();
    if (bookIds.length === 0) return flags;
    const rows = await this.db
      .select({
        bookId: fanficWatches.bookId,
        updateAvailable: fanficWatches.updateAvailable,
        newContentUnread: fanficWatches.newContentUnread,
      })
      .from(fanficWatches)
      .where(
        and(
          eq(fanficWatches.userId, userId),
          eq(fanficWatches.enabled, true),
          inArray(fanficWatches.bookId, bookIds),
          or(eq(fanficWatches.updateAvailable, true), eq(fanficWatches.newContentUnread, true)),
        )!,
      );
    for (const row of rows) {
      flags.set(row.bookId, {
        updateAvailable: row.updateAvailable === true,
        newContentUnread: row.newContentUnread === true,
      });
    }
    return flags;
  }

  async insert(values: NewFanficWatch): Promise<FanficWatchRow> {
    const [row] = await this.db.insert(fanficWatches).values(values).returning();
    return row!;
  }

  async update(id: number, values: Partial<NewFanficWatch>): Promise<FanficWatchRow> {
    const [row] = await this.db
      .update(fanficWatches)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(fanficWatches.id, id))
      .returning();
    return row!;
  }

  /** Shared-file replace: sync baselines/badges for every enabled watcher of the book. */
  async updateEnabledWatchesForBook(bookId: number, values: Partial<NewFanficWatch>): Promise<FanficWatchRow[]> {
    return this.db
      .update(fanficWatches)
      .set({ ...values, updatedAt: new Date() })
      .where(and(eq(fanficWatches.bookId, bookId), eq(fanficWatches.enabled, true))!)
      .returning();
  }

  async findBookPlacement(bookId: number) {
    const [row] = await this.db
      .select({
        bookId: books.id,
        libraryId: books.libraryId,
        primaryFileId: books.primaryFileId,
        organizationMode: libraries.organizationMode,
        readOnly: libraries.readOnly,
        folderPath: books.folderPath,
        title: bookMetadata.title,
      })
      .from(books)
      .innerJoin(libraries, eq(libraries.id, books.libraryId))
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(eq(books.id, bookId))
      .limit(1);
    return row ?? null;
  }

  async findEpubFile(bookId: number, preferredFileId?: number | null) {
    const rows = await this.db
      .select({
        id: bookFiles.id,
        format: bookFiles.format,
        absolutePath: bookFiles.absolutePath,
        fileHash: bookFiles.fileHash,
        role: bookFiles.role,
      })
      .from(bookFiles)
      .where(eq(bookFiles.bookId, bookId));
    const epubs = rows.filter((row) => {
      const format = row.format?.toLowerCase();
      return format === 'epub' || format === 'kepub';
    });
    if (epubs.length === 0) return null;
    if (preferredFileId != null) {
      const preferred = epubs.find((row) => row.id === preferredFileId);
      if (preferred) return preferred;
    }
    return epubs.find((row) => row.role === 'primary') ?? epubs[0]!;
  }

  findProgressForFile(fileId: number) {
    return this.db
      .select({
        userId: readingProgress.userId,
        percentage: readingProgress.percentage,
        cfi: readingProgress.cfi,
        koboLocationSource: readingProgress.koboLocationSource,
      })
      .from(readingProgress)
      .where(eq(readingProgress.bookFileId, fileId));
  }

  async clearLocatorsAndSetPercentage(
    fileId: number,
    updates: Array<{ userId: number; percentage: number | null; cfi?: string | null; koboLocationSource?: string | null }>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(readingProgress)
        .set({
          cfi: null,
          koreaderProgress: null,
          pageNumber: null,
          positionSeconds: null,
          mediaOverlayFragment: null,
          mediaOverlaySectionIndex: null,
          updatedAt: sql`${readingProgress.updatedAt}`,
        })
        .where(eq(readingProgress.bookFileId, fileId));

      for (const update of updates) {
        if (update.percentage == null && update.cfi == null && update.koboLocationSource === undefined) continue;
        await tx
          .update(readingProgress)
          .set({
            ...(update.percentage != null ? { percentage: update.percentage } : {}),
            ...(update.cfi !== undefined ? { cfi: update.cfi } : {}),
            ...(update.koboLocationSource !== undefined ? { koboLocationSource: update.koboLocationSource } : {}),
            updatedAt: new Date(),
            textUpdatedAt: new Date(),
          })
          .where(and(eq(readingProgress.bookFileId, fileId), eq(readingProgress.userId, update.userId))!);
      }
    });
  }
}
