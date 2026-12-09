import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

import { DB } from '../../db';
import * as schema from '../../db/schema';
import { fanficDetectQueue } from '../../db/schema';

type Db = NodePgDatabase<typeof schema>;

export type FanficDetectQueueRow = typeof fanficDetectQueue.$inferSelect;
export type NewFanficDetectQueue = typeof fanficDetectQueue.$inferInsert;

@Injectable()
export class FanficDetectQueueRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  findById(id: number) {
    return this.db.query.fanficDetectQueue.findFirst({
      where: eq(fanficDetectQueue.id, id),
    });
  }

  findActiveByUserAndBook(userId: number, bookId: number) {
    return this.db.query.fanficDetectQueue.findFirst({
      where: and(
        eq(fanficDetectQueue.userId, userId),
        eq(fanficDetectQueue.bookId, bookId),
        inArray(fanficDetectQueue.status, ['pending', 'claimed']),
      ),
    });
  }

  findByWatchId(watchId: number) {
    return this.db.query.fanficDetectQueue.findFirst({
      where: eq(fanficDetectQueue.watchId, watchId),
    });
  }

  async upsertPending(
    row: Pick<NewFanficDetectQueue, 'userId' | 'watchId' | 'bookId' | 'libraryId' | 'sourceUrl' | 'site' | 'reason'>,
  ): Promise<FanficDetectQueueRow> {
    const existing = await this.findByWatchId(row.watchId);
    if (!existing) {
      const [inserted] = await this.db
        .insert(fanficDetectQueue)
        .values({
          ...row,
          status: 'pending',
          claimToken: null,
          claimedAt: null,
          leaseExpiresAt: null,
          completedAt: null,
          lastError: null,
        })
        .returning();
      return inserted!;
    }

    // Re-queue completed/failed, or refresh still-active rows with fresh URL/reason.
    const [updated] = await this.db
      .update(fanficDetectQueue)
      .set({
        userId: row.userId,
        bookId: row.bookId,
        libraryId: row.libraryId,
        sourceUrl: row.sourceUrl,
        site: row.site,
        reason: row.reason,
        status: 'pending',
        claimToken: null,
        claimedAt: null,
        leaseExpiresAt: null,
        completedAt: null,
        lastError: null,
        updatedAt: new Date(),
      })
      .where(eq(fanficDetectQueue.id, existing.id))
      .returning();
    return updated!;
  }

  /**
   * Lease up to `limit` claimable rows for this user (pending, or claimed with expired lease).
   */
  async claimBatch(opts: {
    userId: number;
    limit: number;
    libraryId?: number;
    bookId?: number;
    claimToken: string;
    leaseExpiresAt: Date;
  }): Promise<FanficDetectQueueRow[]> {
    const now = new Date();
    const claimable: SQL = or(
      eq(fanficDetectQueue.status, 'pending'),
      and(eq(fanficDetectQueue.status, 'claimed'), or(isNull(fanficDetectQueue.leaseExpiresAt), lt(fanficDetectQueue.leaseExpiresAt, now))),
    )!;
    const predicates: SQL[] = [eq(fanficDetectQueue.userId, opts.userId), claimable];
    if (opts.libraryId != null) predicates.push(eq(fanficDetectQueue.libraryId, opts.libraryId));
    if (opts.bookId != null) predicates.push(eq(fanficDetectQueue.bookId, opts.bookId));

    const candidates = await this.db
      .select({ id: fanficDetectQueue.id })
      .from(fanficDetectQueue)
      .where(and(...predicates))
      .orderBy(asc(fanficDetectQueue.id))
      .limit(opts.limit);

    if (candidates.length === 0) return [];

    const ids = candidates.map((row) => row.id);
    return this.db
      .update(fanficDetectQueue)
      .set({
        status: 'claimed',
        claimToken: opts.claimToken,
        claimedAt: now,
        leaseExpiresAt: opts.leaseExpiresAt,
        completedAt: null,
        lastError: null,
        updatedAt: now,
      })
      .where(and(eq(fanficDetectQueue.userId, opts.userId), inArray(fanficDetectQueue.id, ids))!)
      .returning();
  }

  async markTerminal(
    id: number,
    userId: number,
    patch: { status: 'completed' | 'failed'; lastError?: string | null },
  ): Promise<FanficDetectQueueRow | null> {
    const [updated] = await this.db
      .update(fanficDetectQueue)
      .set({
        status: patch.status,
        completedAt: new Date(),
        lastError: patch.lastError ?? null,
        claimToken: null,
        leaseExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(fanficDetectQueue.id, id), eq(fanficDetectQueue.userId, userId))!)
      .returning();
    return updated ?? null;
  }

  /** Expire stale leases back to pending (best-effort housekeeping). */
  async releaseExpiredLeases(now = new Date()): Promise<number> {
    const result = await this.db
      .update(fanficDetectQueue)
      .set({
        status: 'pending',
        claimToken: null,
        claimedAt: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(and(eq(fanficDetectQueue.status, 'claimed'), lt(fanficDetectQueue.leaseExpiresAt, now))!)
      .returning({ id: fanficDetectQueue.id });
    return result.length;
  }

  countActiveForUser(userId: number) {
    return this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(fanficDetectQueue)
      .where(and(eq(fanficDetectQueue.userId, userId), inArray(fanficDetectQueue.status, ['pending', 'claimed'])))
      .then((rows) => rows[0]?.count ?? 0);
  }
}
