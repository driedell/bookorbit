import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LIGHT_META_AO3_429_DEFAULT_WAIT_MS,
  LIGHT_META_AO3_429_MAX_WAIT_MS,
  LIGHT_META_AO3_CIRCUIT_FAILURES,
  ao3LibraryRateLimitWaitMs,
  LIGHT_META_FETCH_TIMEOUT_MS,
  LIGHT_META_LIBRARY_GAP_MS,
  LIGHT_META_MAX_WAIT_MS,
  fetchWithUpdatePoliteness,
} from './politeness';

vi.mock('../sites/dom', () => ({
  sleep: vi.fn(() => Promise.resolve()),
}));

describe('fetchWithUpdatePoliteness', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('caps Retry-After waits with maxWaitMs for light-meta', async () => {
    const { sleep } = await import('../sites/dom');
    const sleepMock = vi.mocked(sleep);
    let attempts = 0;
    const attempt = vi.fn(() => {
      attempts += 1;
      if (attempts < 3) {
        return Promise.reject(new Error('AO3 fetch failed (429)'));
      }
      return Promise.resolve('ok');
    });

    const result = await fetchWithUpdatePoliteness(attempt, {
      maxAttempts: 3,
      maxWaitMs: LIGHT_META_MAX_WAIT_MS,
      retryAfterMsFromError: () => 120_000,
      isRateLimited: () => true,
    });

    expect(result).toBe('ok');
    expect(attempt).toHaveBeenCalledTimes(3);
    expect(sleepMock).toHaveBeenCalled();
    for (const call of sleepMock.mock.calls) {
      expect(call[0]).toBeLessThanOrEqual(LIGHT_META_MAX_WAIT_MS);
    }
  });

  it('stops after maxAttempts without uncapped waits', async () => {
    const { sleep } = await import('../sites/dom');
    const sleepMock = vi.mocked(sleep);
    const attempt = vi.fn(() => Promise.reject(new Error('AO3 fetch failed (429)')));

    await expect(
      fetchWithUpdatePoliteness(attempt, {
        maxAttempts: 3,
        maxWaitMs: LIGHT_META_MAX_WAIT_MS,
        retryAfterMsFromError: () => 180_000,
      }),
    ).rejects.toThrow(/429/);

    expect(attempt).toHaveBeenCalledTimes(3);
    expect(sleepMock).toHaveBeenCalledTimes(2);
    for (const call of sleepMock.mock.calls) {
      expect(call[0]).toBeLessThanOrEqual(LIGHT_META_MAX_WAIT_MS);
    }
  });

  it('fails immediately on 429 when retryOnRateLimit is false', async () => {
    const { sleep } = await import('../sites/dom');
    const sleepMock = vi.mocked(sleep);
    const attempt = vi.fn(() => Promise.reject(new Error('Failed to fetch (429): https://archiveofourown.org/works/1')));

    await expect(
      fetchWithUpdatePoliteness(attempt, {
        maxAttempts: 3,
        maxWaitMs: LIGHT_META_MAX_WAIT_MS,
        retryOnRateLimit: false,
        isRateLimited: () => true,
      }),
    ).rejects.toThrow(/429/);

    expect(attempt).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });
});

describe('light-meta library check budgets', () => {
  it('keeps hang timeout and gap under the 1s/book target', () => {
    expect(LIGHT_META_FETCH_TIMEOUT_MS).toBeLessThanOrEqual(1_500);
    expect(LIGHT_META_LIBRARY_GAP_MS).toBeLessThanOrEqual(100);
    expect(LIGHT_META_AO3_CIRCUIT_FAILURES).toBeGreaterThanOrEqual(1);
  });
});

describe('ao3LibraryRateLimitWaitMs', () => {
  it('honors a short Retry-After and caps a long one', () => {
    expect(ao3LibraryRateLimitWaitMs(5_000)).toBe(5_000);
    expect(ao3LibraryRateLimitWaitMs(90_000)).toBe(LIGHT_META_AO3_429_MAX_WAIT_MS);
    expect(LIGHT_META_AO3_429_MAX_WAIT_MS).toBe(30_000);
  });

  it('falls back to the short default pause when Retry-After is missing', () => {
    expect(ao3LibraryRateLimitWaitMs(undefined)).toBe(LIGHT_META_AO3_429_DEFAULT_WAIT_MS);
    expect(LIGHT_META_AO3_429_DEFAULT_WAIT_MS).toBe(15_000);
  });
});
