/** Subset of FicHub `/api/v0/epub` JSON we care about. */
export interface FicHubEpubApiResponse {
  err: number;
  epub_url?: string;
  urls?: { epub?: string };
  slug?: string;
  info?: string;
  meta?: {
    title?: string;
    author?: string;
    chapters?: number;
    words?: number;
    status?: string;
    updated?: string;
    created?: string;
    description?: string;
    source?: string;
    rawExtendedMeta?: {
      id?: string;
      language?: string;
      genres?: string;
      characters?: string;
      rated?: string;
      raw_fandom?: string;
      words?: string;
      chapters?: string;
    };
  };
  notes?: string[];
}

export interface FicHubEpubDownload {
  buffer: Buffer;
  /** Suggested download filename (from slug or title). */
  filename: string;
  /** Absolute URL used for the EPUB GET. */
  downloadUrl: string;
  /** Raw API payload (for degraded metadata fallback). */
  api: FicHubEpubApiResponse;
  durationMs: number;
}

export class FicHubError extends Error {
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly code: 'rate_limited' | 'not_found' | 'timeout' | 'bad_response' | 'download_failed' | 'upstream';

  constructor(message: string, opts: { code: FicHubError['code']; status?: number; retryAfterMs?: number }) {
    super(message);
    this.name = 'FicHubError';
    this.code = opts.code;
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
  }
}
