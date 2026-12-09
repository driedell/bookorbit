import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

import { users } from './auth';
import { books } from './books';
import { timestamptz } from './columns';
import { fanficWatches } from './fanfic-watches';

/**
 * Deferred light-meta detect queue. Nest enqueues due / Scan watches; a paired Chrome
 * extension claims a leased batch, runs browser light-meta, then report-update / complete.
 */
export const fanficDetectQueue = pgTable(
  'fanfic_detect_queue',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    watchId: integer('watch_id')
      .notNull()
      .references(() => fanficWatches.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    libraryId: integer('library_id').notNull(),
    sourceUrl: text('source_url').notNull(),
    site: varchar('site', { length: 20 }).notNull().default('unknown'),
    /** pending | claimed | completed | failed */
    status: varchar('status', { length: 20 }).notNull().default('pending'),
    /** scheduled | manual_scan */
    reason: varchar('reason', { length: 32 }).notNull().default('scheduled'),
    claimToken: varchar('claim_token', { length: 64 }),
    claimedAt: timestamptz('claimed_at'),
    leaseExpiresAt: timestamptz('lease_expires_at'),
    completedAt: timestamptz('completed_at'),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('fanfic_detect_queue_watch_uidx').on(t.watchId),
    index('fanfic_detect_queue_claim_idx').on(t.status, t.leaseExpiresAt, t.id),
    index('fanfic_detect_queue_user_status_idx').on(t.userId, t.status),
    index('fanfic_detect_queue_library_idx').on(t.libraryId, t.status),
    check('fanfic_detect_queue_status_chk', sql`${t.status} in ('pending', 'claimed', 'completed', 'failed')`),
    check('fanfic_detect_queue_reason_chk', sql`${t.reason} in ('scheduled', 'manual_scan')`),
    check('fanfic_detect_queue_site_chk', sql`${t.site} in ('ao3', 'ffn', 'wattpad', 'royalroad', 'unknown')`),
  ],
);
