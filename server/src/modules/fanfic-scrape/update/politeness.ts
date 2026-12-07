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

/**
 * Light-meta targets under 1s per book on a healthy host (typical AO3 navigate ~0.1–0.8s).
 * Fail fast on 429 / hang instead of multi-retry cooldown (library check must stay snappy).
 * Cap hang waits well under 1s so one overloaded AO3 reply cannot burn 5s per book.
 */
export const LIGHT_META_FETCH_TIMEOUT_MS = 1_200;
/** Single attempt: 429/timeouts must not stack into multi-second cooldowns. */
export const LIGHT_META_FETCH_ATTEMPTS = 1;
/** Cap backoff if attempts are raised later; 429 retries stay disabled for light-meta. */
export const LIGHT_META_MAX_WAIT_MS = 200;
/** Gap between library light-check books (sequential politeness). */
export const LIGHT_META_LIBRARY_GAP_MS = 40;
/**
 * After this many consecutive AO3 *hard* failures (timeout/unreachable) in one library/scheduled
 * check, skip remaining AO3. HTTP 429 does not open this circuit — Scan pauses and resumes instead.
 */
export const LIGHT_META_AO3_CIRCUIT_FAILURES = 2;
/** Warm AO3 TLS/DNS before the first library light-meta fetch. */
export const LIGHT_META_AO3_WARMUP_TIMEOUT_MS = 800;
/** Extra attempts after an AO3 429 during library/scheduled Scan (pause then retry same book). */
export const LIGHT_META_AO3_429_RETRIES = 2;
/** Default pause when AO3 429 has no Retry-After. */
export const LIGHT_META_AO3_429_DEFAULT_WAIT_MS = 60_000;
/** Cap each AO3 429 pause so one Scan cannot stall unboundedly per book. */
export const LIGHT_META_AO3_429_MAX_WAIT_MS = 120_000;

/** Resolve wait for AO3 library Scan after a 429 (Retry-After preferred). */
export function ao3LibraryRateLimitWaitMs(retryAfterMs: number | undefined, failedAttempt: number): number {
  const attempt = Math.max(1, failedAttempt);
  const base =
    typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : LIGHT_META_AO3_429_DEFAULT_WAIT_MS;
  return Math.min(LIGHT_META_AO3_429_MAX_WAIT_MS, Math.round(base * attempt));
}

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
    /** When false, a rate-limit error fails immediately (no backoff retry). */
    retryOnRateLimit?: boolean;
  },
): Promise<T> {
  const maxAttempts = opts?.maxAttempts ?? FFN_CHAPTER_ATTEMPTS;
  let lastError: unknown;
  for (let n = 1; n <= maxAttempts; n++) {
    try {
      return await attempt();
    } catch (err) {
      lastError = err;
      const rateLimited = opts?.isRateLimited?.(err) ?? (err instanceof Error && (/\(429\)/.test(err.message) || /rate.?limit/i.test(err.message)));
      if (rateLimited && opts?.retryOnRateLimit === false) break;
      if (n >= maxAttempts) break;
      const retryAfterMs = opts?.retryAfterMsFromError?.(err);
      let waitMs = ffnRetryBackoffMs(n, { retryAfterMs });
      if (typeof opts?.maxWaitMs === 'number' && Number.isFinite(opts.maxWaitMs)) {
        waitMs = Math.min(waitMs, Math.max(0, opts.maxWaitMs));
      }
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
