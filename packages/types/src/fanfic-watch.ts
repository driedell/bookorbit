export const FANFIC_SITES = ["ao3", "ffn", "wattpad", "unknown"] as const;
export type FanficSite = (typeof FANFIC_SITES)[number];

/** Extension Pull stages posted to POST …/fanfic-watch/pull-progress. */
export const FANFIC_PULL_PROGRESS_STAGES = [
  "waiting",
  "tab",
  "scrape",
  "epub",
  "upload",
  "metadata",
  "done",
  "fail",
] as const;
export type FanficPullProgressStage = (typeof FANFIC_PULL_PROGRESS_STAGES)[number];

/** Per-user watch + baselines for a Linked fanfic book. */
export type FanficWatch = {
  id: number;
  bookId: number;
  libraryId: number;
  enabled: boolean;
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
  lastCheckedAt: string | null;
  pullRequestedAt: string | null;
  lastPulledAt: string | null;
  /** Live Pull progress from the extension (null fields until the first progress POST). */
  pullProgressStage: FanficPullProgressStage | string | null;
  pullProgressDetail: string | null;
  /** 0–100 when known; null → UI shows an indeterminate bar. */
  pullProgressPercent: number | null;
  pullProgressAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Body for POST /books/:bookId/fanfic-watch/pull-progress (extension → BookOrbit). */
export type FanficWatchPullProgressRequest = {
  stage: FanficPullProgressStage | string;
  detail?: string | null;
  /** Optional 0–100. Omit or null for indeterminate. */
  percent?: number | null;
};

export type FanficWatchListResponse = {
  items: FanficWatch[];
};

export type FanficWatchUpsertRequest = {
  enabled: boolean;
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
