export const FANFIC_SITES = ["ao3", "ffn", "wattpad", "royalroad", "unknown"] as const;
export type FanficSite = (typeof FANFIC_SITES)[number];

/** Extension Pull stages posted to POST …/fanfic-watch/pull-progress (0.3.21+). */
export const FANFIC_PULL_PROGRESS_STAGES = ["queued", "opening", "scrape", "epub", "upload", "metadata", "done", "error"] as const;
export type FanficPullProgressStage = (typeof FANFIC_PULL_PROGRESS_STAGES)[number];

export const FANFIC_PULL_PROGRESS_MODES = ["offscreen", "tab"] as const;
export type FanficPullProgressMode = (typeof FANFIC_PULL_PROGRESS_MODES)[number];

/** Live Pull progress from the extension (null when idle / pullRequestedAt is null). */
export type FanficWatchPullProgress = {
  stage: FanficPullProgressStage | string;
  detail: string | null;
  /** 0–100 when known; null → UI shows an indeterminate bar. */
  percent: number | null;
  current: number | null;
  total: number | null;
  mode: FanficPullProgressMode | string | null;
  /** ISO-8601 set by BookOrbit when storing the progress POST. */
  updatedAt: string;
};

/** Per-user watch + baselines for a Linked fanfic book. */
export type FanficWatch = {
  id: number;
  bookId: number;
  libraryId: number;
  enabled: boolean;
  /** When true with Watch on, report-update queues Pull automatically. */
  autoPull: boolean;
  sourceUrl: string;
  site: FanficSite;
  bookTitle: string | null;
  organizationMode: "book_per_folder" | "book_per_file";
  /** True when Pull is blocked (book_per_file libraries). */
  pullUnsupported: boolean;
  baselineChapterCount: number | null;
  baselineUpdatedAt: string | null;
  baselineWordCount: number | null;
  remoteChapterCount: number | null;
  remoteUpdatedAt: string | null;
  remoteWordCount: number | null;
  updateAvailable: boolean;
  updateAvailableAt: string | null;
  /** True after a successful Pull replace until the user opens the book in the web reader. */
  newContentUnread: boolean;
  contentDownloadedAt: string | null;
  lastCheckedAt: string | null;
  pullRequestedAt: string | null;
  lastPulledAt: string | null;
  /** Nested progress while a pull is pending; null when idle. */
  pullProgress: FanficWatchPullProgress | null;
  createdAt: string;
  updatedAt: string;
};

/** Body for POST /books/:bookId/fanfic-watch/pull-progress (extension → BookOrbit). */
export type FanficWatchPullProgressRequest = {
  stage: FanficPullProgressStage | string;
  detail?: string | null;
  /** Optional 0–100. Omit or null for indeterminate. */
  percent?: number | null;
  current?: number | null;
  total?: number | null;
  mode?: FanficPullProgressMode | string | null;
};

export type FanficWatchListResponse = {
  items: FanficWatch[];
};

export type FanficWatchUpsertRequest = {
  enabled: boolean;
  /** Requires Watch; omitted on update keeps the existing value; insert defaults false. */
  autoPull?: boolean;
  /** Optional initial baselines when enabling (e.g. from the last Send). */
  baselineChapterCount?: number | null;
  baselineUpdatedAt?: string | null;
  baselineWordCount?: number | null;
  site?: FanficSite;
};

export type FanficWatchReportUpdateRequest = {
  chapterCount?: number | null;
  updatedAt?: string | null;
  wordCount?: number | null;
  site?: FanficSite;
  /** When true, treat this as a successful light check with no advance (updates lastCheckedAt only). */
  unchanged?: boolean;
};

export type FanficWatchPullRequestResponse = {
  watch: FanficWatch;
  /** Extension should full-scrape this URL and POST replace. */
  sourceUrl: string;
  bookId: number;
};

export type FanficWatchReplaceResult = {
  bookId: number;
  fileId: number;
  watch: FanficWatch;
  resume: {
    chapterIndex: number | null;
    percentage: number | null;
  };
};

/** Books Nest could not light-check; extension may fetch HTML with the user's browser session. */
export type LibraryFanficAssistNeeded = {
  bookId: number;
  sourceUrl: string;
  site: "ao3";
};

/** Library header light-check job progress (GET/POST …/libraries/:id/fanfic-watch/check). */
export type LibraryFanficCheckStatus = {
  libraryId: number;
  status: "idle" | "running" | "completed";
  total: number;
  checked: number;
  updatesFound: number;
  failed: number;
  /** Watched books not finished yet (includes the one currently fetching). */
  pendingBookIds: number[];
  currentBookId: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  failures: Array<{ bookId: number; error: string }>;
  /**
   * Legacy AO3 Nest-assist list. Hybrid Scan leaves this empty; light-meta runs in the extension.
   * Kept so older clients still parse the payload.
   */
  assistNeeded: LibraryFanficAssistNeeded[];
  /**
   * True while a hybrid Scan job is waiting on a paired extension (or claim worker)
   * to POST report-update / complete for pending watches.
   */
  waitingForExtension: boolean;
};

/** One light-meta check claimed by a paired extension from Nest's deferred detect queue. */
export type FanficDetectClaimItem = {
  claimId: number;
  watchId: number;
  bookId: number;
  libraryId: number;
  sourceUrl: string;
  site: FanficSite;
  reason: "scheduled" | "manual_scan";
  leaseExpiresAt: string;
};

export type FanficDetectClaimResponse = {
  items: FanficDetectClaimItem[];
  /** ISO-8601 shared lease end for this claim batch. */
  leaseExpiresAt: string | null;
};

export type FanficDetectClaimRequest = {
  /** Max items to lease (server-capped). */
  limit?: number;
  /** Optional library scope (manual Scan / library-filtered claim). */
  libraryId?: number;
  /** Optional book scope (Details Scan Fanfic / FANFIC_CHECK_NOW). */
  bookId?: number;
  /** Soft lease hint in seconds (server clamps). */
  leaseSeconds?: number;
};

export type FanficDetectCompleteRequest = {
  /** Preferred: claim id from POST /fanfic-detect/claim. */
  claimId?: number;
  /** Fallback when claimId unknown: complete the active queue row for this book. */
  bookId?: number;
  /** When false, marks the claim failed without requiring report-update. */
  ok?: boolean;
  error?: string | null;
};

/** Optional Checking progress while the extension runs light-meta (POST /fanfic-detect/progress). */
export type FanficDetectProgressRequest = {
  /** When omitted, Nest no-ops (alarm backup without library scope). */
  libraryId?: number;
  running?: boolean;
  currentBookId?: number | null;
  pendingBookIds?: number[];
  checked?: number;
  total?: number;
  updatesFound?: number;
  failed?: number;
  detail?: string;
};
