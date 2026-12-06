import { JSDOM } from 'jsdom';

import { parseRetryAfterMs } from '../ffn/fetch-polite';
import { FanficFetchError } from './fetch-error';

/** Browser-like UA: AO3/FFN often 429 custom bot strings harder than normal browsers. */
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function textContent(el: Element | null | undefined): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

export function parseHtml(html: string, url?: string): Document {
  return new JSDOM(html, { url: url || 'https://example.invalid/' }).window.document;
}

function defaultHeaders(accept: string, init?: RequestInit): HeadersInit {
  return {
    'User-Agent': DEFAULT_UA,
    Accept: accept,
    'Accept-Language': 'en-US,en;q=0.9',
    ...(init?.headers ?? {}),
  };
}

function throwFetchFailure(kind: 'html' | 'json', res: Response, url: string): never {
  const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
  const label = kind === 'json' ? 'Failed to fetch JSON' : 'Failed to fetch';
  throw new FanficFetchError(`${label} (${res.status}): ${url}`, {
    status: res.status,
    url,
    retryAfterMs,
  });
}

export async function fetchHtml(url: string, init?: RequestInit): Promise<string> {
  const res = await fetch(url, {
    ...init,
    headers: defaultHeaders('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', init),
    redirect: init?.redirect ?? 'follow',
  });
  if (!res.ok) throwFetchFailure('html', res, url);
  return res.text();
}

export async function fetchDocument(url: string, init?: RequestInit): Promise<Document> {
  const html = await fetchHtml(url, init);
  return parseHtml(html, url);
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: defaultHeaders('application/json', init),
    redirect: init?.redirect ?? 'follow',
  });
  if (!res.ok) throwFetchFailure('json', res, url);
  return res.json() as Promise<T>;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
