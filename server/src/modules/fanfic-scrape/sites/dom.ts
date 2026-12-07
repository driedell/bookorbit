import { JSDOM } from 'jsdom';

import { parseRetryAfterMs } from '../ffn/fetch-polite';
import { FanficFetchError, isCloudflareChallengeHtml } from './fetch-error';

/** Browser-like UA: custom bot strings are blocked harder by AO3/FFN/Cloudflare. */
export const FANFIC_BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function textContent(el: Element | null | undefined): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

export function parseHtml(html: string, url?: string): Document {
  return new JSDOM(html, { url: url || 'https://example.invalid/' }).window.document;
}

export function defaultFanficHeaders(accept: string, init?: RequestInit): HeadersInit {
  return {
    'User-Agent': FANFIC_BROWSER_UA,
    Accept: accept,
    'Accept-Language': 'en-US,en;q=0.9',
    ...(init?.headers ?? {}),
  };
}

function throwFetchFailure(kind: 'html' | 'json', res: Response, url: string, bodyText: string): never {
  const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
  const cloudflareChallenge = isCloudflareChallengeHtml(bodyText);
  const label = kind === 'json' ? 'Failed to fetch JSON' : 'Failed to fetch';
  throw new FanficFetchError(`${label} (${res.status}): ${url}`, {
    status: res.status,
    url,
    retryAfterMs,
    cloudflareChallenge,
  });
}

export async function fetchHtml(url: string, init?: RequestInit): Promise<string> {
  const res = await fetch(url, {
    ...init,
    headers: defaultFanficHeaders('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', init),
    redirect: init?.redirect ?? 'follow',
  });
  const html = await res.text();
  if (!res.ok) throwFetchFailure('html', res, url, html);
  if (isCloudflareChallengeHtml(html)) {
    throw new FanficFetchError(`Failed to fetch (403): ${url}`, {
      status: 403,
      url,
      cloudflareChallenge: true,
    });
  }
  return html;
}

export async function fetchDocument(url: string, init?: RequestInit): Promise<Document> {
  const html = await fetchHtml(url, init);
  return parseHtml(html, url);
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: defaultFanficHeaders('application/json', init),
    redirect: init?.redirect ?? 'follow',
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throwFetchFailure('json', res, url, body);
  }
  return res.json() as Promise<T>;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
