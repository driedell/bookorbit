/**
 * Shared multi-fetch politeness for update light-checks and Pull chapter fetches.
 * Full scrape reuses FFN schedule: 250ms gap; on failure 1s → 5s → 10s×5 then hard-fail.
 * Light-meta library checks use shorter caps so a 429 does not stall for minutes per book.
 */
import { FFN_CHAPTER_ATTEMPTS, FFN_CHAPTER_GAP_MS, FFN_RETRY_WAIT_MS, ffnRetryBackoffMs, parseRetryAfterMs } from '../ffn/fetch-polite';
import { sleep } from '../sites/dom';

export {
  FFN_CHAPTER_ATTEMPTS as UPDATE_FETCH_ATTEMPTS,
  FFN_CHAPTER_GAP_MS as UPDATE_FETCH_GAP_MS,
  FFN_RETRY_WAIT_MS as UPDATE_RETRY_WAIT_MS,
  ffnRetryBackoffMs as updateRetryBackoffMs,
  parseRetryAfterMs,
};

/** Per-request abort for light-meta HTML/JSON fetches. */
export const LIGHT_META_FETCH_TIMEOUT_MS = 20_000;
/** 1 initial + 2 retries — enough for a blip, not a multi-minute cooldown. */
export const LIGHT_META_FETCH_ATTEMPTS = 3;
/** Cap Retry-After / backoff waits during light-meta (AO3 often returns long Retry-After). */
export const LIGHT_META_MAX_WAIT_MS = 5_000;

export async function gapBeforeNextFetch(ms: number = FFN_CHAPTER_GAP_MS): Promise<void> {
  if (ms > 0) await sleep(ms);
}

export type FetchAttemptFn<T> = () => Promise<T>;

/**
 * Run a fetch with the shared retry schedule. Serializes naturally when awaited
 * in a loop with {@link gapBeforeNextFetch} between successes.
 */
export async function fetchWithUpdatePoliteness<T>(
  attempt: FetchAttemptFn<T>,
  opts?: {
    onWait?: (waitMs: number, failedAttempt: number, rateLimited: boolean) => void;
    isRateLimited?: (err: unknown) => boolean;
    retryAfterMsFromError?: (err: unknown) => number | undefined;
    /** Override attempt count (default: full FFN chapter schedule). */
    maxAttempts?: number;
    /** Cap each backoff wait (including Retry-After). */
    maxWaitMs?: number;
  },
): Promise<T> {
  const maxAttempts = opts?.maxAttempts ?? FFN_CHAPTER_ATTEMPTS;
  let lastError: unknown;
  for (let n = 1; n <= maxAttempts; n++) {
    try {
      return await attempt();
    } catch (err) {
      lastError = err;
      if (n >= maxAttempts) break;
      const retryAfterMs = opts?.retryAfterMsFromError?.(err);
      let waitMs = ffnRetryBackoffMs(n, { retryAfterMs });
      if (typeof opts?.maxWaitMs === 'number' && Number.isFinite(opts.maxWaitMs)) {
        waitMs = Math.min(waitMs, Math.max(0, opts.maxWaitMs));
      }
      const rateLimited = opts?.isRateLimited?.(err) ?? (err instanceof Error && (/\(429\)/.test(err.message) || /rate.?limit/i.test(err.message)));
      opts?.onWait?.(waitMs, n, rateLimited);
      await sleep(waitMs);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/** Stable sort key: AO3 first, then FFN, then Wattpad, then unknown. */
export function sourcePollOrder(source: string | undefined): number {
  switch (source) {
    case 'ao3':
      return 0;
    case 'ffn':
      return 1;
    case 'wattpad':
      return 2;
    default:
      return 9;
  }
}
