import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, serial, text, timestamp, uniqueIndex, varchar } from 'drizzle-orm/pg-core';

import { users } from './auth';
import { books } from './books';
import { timestamptz } from './columns';

/**
 * Per-user fanfic update watches. Baselines live here so the Chrome extension can light-poll
 * without stuffing chrome.storage, and so inbox / library "New chapters" survive closing Chrome.
 */
export const fanficWatches = pgTable(
  'fanfic_watches',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookId: integer('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    /** When true with Watch on, report-update queues Pull automatically (same as Pull Update). */
    autoPull: boolean('auto_pull').notNull().default(false),
    /** Canonical work URL copied from the book's Link custom field when watching starts. */
    sourceUrl: text('source_url').notNull(),
    site: varchar('site', { length: 20 }).notNull().default('unknown'),
    baselineChapterCount: integer('baseline_chapter_count'),
    baselineUpdatedAt: timestamptz('baseline_updated_at'),
    baselineWordCount: integer('baseline_word_count'),
    remoteChapterCount: integer('remote_chapter_count'),
    remoteUpdatedAt: timestamptz('remote_updated_at'),
    remoteWordCount: integer('remote_word_count'),
    updateAvailable: boolean('update_available').notNull().default(false),
    updateAvailableAt: timestamptz('update_available_at'),
    /**
     * True after a successful Pull replace until the user opens the book in the web reader.
     * Cleared when a newer remote update is detected (Update available takes over).
     */
    newContentUnread: boolean('new_content_unread').notNull().default(false),
    /** When the library EPUB was last successfully replaced by Pull / auto-pull. */
    contentDownloadedAt: timestamptz('content_downloaded_at'),
    /** Remote chapter count the user dismissed without pulling; suppress notify until remote advances. */
    dismissedRemoteChapterCount: integer('dismissed_remote_chapter_count'),
    lastCheckedAt: timestamptz('last_checked_at'),
    /** Set when BookOrbit asks the extension to full-scrape + replace; cleared after successful replace. */
    pullRequestedAt: timestamptz('pull_requested_at'),
    lastPulledAt: timestamptz('last_pulled_at'),
    /** Extension Pull progress: queued|opening|scrape|epub|upload|metadata|done|error. */
    pullProgressStage: varchar('pull_progress_stage', { length: 32 }),
    pullProgressDetail: text('pull_progress_detail'),
    /** 0–100 when the extension knows a fraction; null → UI indeterminate bar. */
    pullProgressPercent: integer('pull_progress_percent'),
    pullProgressCurrent: integer('pull_progress_current'),
    pullProgressTotal: integer('pull_progress_total'),
    /** How scrape is running: offscreen|tab. */
    pullProgressMode: varchar('pull_progress_mode', { length: 16 }),
    pullProgressAt: timestamptz('pull_progress_at'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    uniqueIndex('fanfic_watches_user_book_uidx').on(t.userId, t.bookId),
    index('fanfic_watches_user_update_idx').on(t.userId, t.updateAvailable),
    index('fanfic_watches_user_new_content_idx').on(t.userId, t.newContentUnread),
    index('fanfic_watches_user_pull_idx').on(t.userId, t.pullRequestedAt),
    index('fanfic_watches_enabled_checked_idx').on(t.enabled, t.lastCheckedAt),
    index('fanfic_watches_book_idx').on(t.bookId),
    check('fanfic_watches_site_chk', sql`${t.site} in ('ao3', 'ffn', 'wattpad', 'royalroad', 'unknown')`),
    check('fanfic_watches_baseline_chapter_nonneg_chk', sql`${t.baselineChapterCount} is null or ${t.baselineChapterCount} >= 0`),
    check('fanfic_watches_remote_chapter_nonneg_chk', sql`${t.remoteChapterCount} is null or ${t.remoteChapterCount} >= 0`),
    check('fanfic_watches_baseline_word_nonneg_chk', sql`${t.baselineWordCount} is null or ${t.baselineWordCount} >= 0`),
    check('fanfic_watches_remote_word_nonneg_chk', sql`${t.remoteWordCount} is null or ${t.remoteWordCount} >= 0`),
    check(
      'fanfic_watches_pull_progress_percent_chk',
      sql`${t.pullProgressPercent} is null or (${t.pullProgressPercent} >= 0 and ${t.pullProgressPercent} <= 100)`,
    ),
    check('fanfic_watches_pull_progress_current_nonneg_chk', sql`${t.pullProgressCurrent} is null or ${t.pullProgressCurrent} >= 0`),
    check('fanfic_watches_pull_progress_total_nonneg_chk', sql`${t.pullProgressTotal} is null or ${t.pullProgressTotal} >= 0`),
    check('fanfic_watches_pull_progress_mode_chk', sql`${t.pullProgressMode} is null or ${t.pullProgressMode} in ('offscreen', 'tab')`),
  ],
);
