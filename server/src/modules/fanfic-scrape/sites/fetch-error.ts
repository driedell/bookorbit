/** Thrown by Nest fanfic fetch helpers when a source site returns a non-OK status. */
export class FanficFetchError extends Error {
  readonly status: number;
  readonly url: string;
  readonly retryAfterMs?: number;

  constructor(message: string, opts: { status: number; url: string; retryAfterMs?: number }) {
    super(message);
    this.name = 'FanficFetchError';
    this.status = opts.status;
    this.url = opts.url;
    this.retryAfterMs = opts.retryAfterMs;
  }
}

export function isFanficFetchError(err: unknown): err is FanficFetchError {
  return err instanceof FanficFetchError;
}

export function isRateLimitedError(err: unknown): boolean {
  if (err instanceof FanficFetchError) return err.status === 429;
  if (!(err instanceof Error)) return false;
  return /\(429\)/.test(err.message) || /rate.?limit/i.test(err.message);
}
