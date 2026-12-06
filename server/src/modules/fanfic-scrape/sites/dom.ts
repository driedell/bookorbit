import { JSDOM } from 'jsdom';

export function textContent(el: Element | null | undefined): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim();
}

export function parseHtml(html: string, url?: string): Document {
  return new JSDOM(html, { url: url || 'https://example.invalid/' }).window.document;
}

export async function fetchHtml(url: string, init?: RequestInit): Promise<string> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'User-Agent': 'BookOrbitFanficScrape/1.0 (+https://github.com/bookorbit/bookorbit)',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`Failed to fetch (${res.status}): ${url}`);
  return res.text();
}

export async function fetchDocument(url: string, init?: RequestInit): Promise<Document> {
  const html = await fetchHtml(url, init);
  return parseHtml(html, url);
}

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'User-Agent': 'BookOrbitFanficScrape/1.0 (+https://github.com/bookorbit/bookorbit)',
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`Failed to fetch JSON (${res.status}): ${url}`);
  return res.json() as Promise<T>;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
