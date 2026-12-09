/** Thrown by Nest fanfic fetch helpers when a source site returns a non-OK status. */
export class FanficFetchError extends Error {
  readonly status: number;
  readonly url: string;
  readonly retryAfterMs?: number;
  /** True when the response is a Cloudflare browser challenge, not a logged-in / restricted work. */
  readonly cloudflareChallenge?: boolean;

  constructor(message: string, opts: { status: number; url: string; retryAfterMs?: number; cloudflareChallenge?: boolean }) {
    super(message);
    this.name = 'FanficFetchError';
    this.status = opts.status;
    this.url = opts.url;
    this.retryAfterMs = opts.retryAfterMs;
    this.cloudflareChallenge = opts.cloudflareChallenge;
  }
}

/**
 * Cloudflare interstitial / bot challenge HTML (often HTTP 403 with title "Just a moment...").
 * Do not match passive bot JS on real pages (AO3 embeds `/cdn-cgi/challenge-platform/scripts/jsd/…`
 * on successful 200 responses).
 */
export function isCloudflareChallengeHtml(html: string | undefined | null): boolean {
  if (!html) return false;
  if (/<title[^>]*>\s*Just a moment/i.test(html)) return true;
  if (/cf-browser-verification|id=["']challenge-form["']|name=["']cf-turnstile-response["']/i.test(html)) return true;
  // Interstitial challenge tokens / orchestrate paths — not the jsd/main.js embed on normal AO3 HTML.
  if (/__cf_chl_(?:rt_)?tk\b|cdn-cgi\/challenge-platform\/(?:h\/|orchestrate)/i.test(html)) return true;
  return false;
}

export function isFanficFetchError(err: unknown): err is FanficFetchError {
  return err instanceof FanficFetchError;
}

export function isRateLimitedError(err: unknown): boolean {
  if (err instanceof FanficFetchError) return err.status === 429;
  if (!(err instanceof Error)) return false;
  return /\(429\)/.test(err.message) || /rate.?limit/i.test(err.message);
}
