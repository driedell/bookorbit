import { withCanonicalSourceUrl } from '../sites/canonical-url';
import { fetchDocument, sleep, textContent } from '../sites/dom';
import { isFanficFetchError } from '../sites/fetch-error';
import { chapterProgressDetail, type ScrapeProgressFn } from '../sites/scrape-progress';
import type { WorkChapter, WorkSnapshot } from '../sites/types';
import { buildFfnChapterList, ffnChapterCoverageComplete, mergeFfnChapterOptions, parseFfnSelectOptions } from './chapters';
import {
  FFN_CHAPTER_ATTEMPTS,
  FFN_CHAPTER_GAP_MS,
  FfnFetchError,
  ffnIncompleteExportMessage,
  ffnRetryBackoffMs,
  ffnRetryWaitMessage,
  isFfnRateLimited,
} from './fetch-polite';
import { parseFfnMetaLine } from './meta';

function storyIdFromUrl(url: string): string {
  const m = new URL(url).pathname.match(/\/s\/(\d+)/);
  if (!m) throw new Error('Not a FanFiction.net story URL (/s/…).');
  return m[1];
}

function canonicalStoryUrl(storyId: string, chapter = 1): string {
  return `https://www.fanfiction.net/s/${storyId}/${chapter}/`;
}

function profileRoot(doc: Document): Element | null {
  return doc.querySelector('#profile_top');
}

function storyBodyHtml(doc: Document): string {
  const el = doc.querySelector('#storytext, #storycontent, .storytext');
  return el?.innerHTML?.trim() || '';
}

function optionMapFromDoc(doc: Document): Map<number, string> {
  const selects = Array.from(doc.querySelectorAll<HTMLSelectElement>('#chap_select, select[name="chapter"]')).filter((s) => s.options.length > 0);
  return parseFfnSelectOptions(
    selects.map((s) => ({
      options: Array.from(s.options).map((o) => ({ value: o.value, text: textContent(o) })),
    })),
  );
}

function fandomFromDoc(doc: Document): string[] {
  const links = Array.from(doc.querySelectorAll('#pre_story_links a, .lc a')).slice(0, 3);
  const names = links.map((a) => textContent(a)).filter((t) => t && !/^FanFiction/i.test(t) && t !== 'Home');
  if (names.length) return [names[names.length - 1]!];
  const crumb = doc.querySelector('#pre_story_links, #content_wrapper_inner > span > a, .lc-left a');
  const single = textContent(crumb);
  return single ? [single] : [];
}

function charactersFromProfile(profile: Element): string[] {
  const fromLinks = Array.from(profile.querySelectorAll<HTMLAnchorElement>('a[href*="/c/"]'))
    .map((a) => textContent(a))
    .filter(Boolean);
  if (fromLinks.length) return [...new Set(fromLinks)];
  return [];
}

function scrapeMetadataFromDoc(doc: Document, storyId: string): WorkSnapshot {
  const profile = profileRoot(doc);
  if (!profile) {
    throw new Error('FanFiction.net story profile not found. Open a story page (/s/…).');
  }

  const title =
    textContent(profile.querySelector('b.xcontrast_txt, b')) ||
    textContent(doc.querySelector('title')).replace(/\s*\|\s*FanFiction$/, '') ||
    'Untitled';

  const authorLinks = Array.from(profile.querySelectorAll<HTMLAnchorElement>('a[href*="/u/"]'));
  const authors = authorLinks.map((a) => textContent(a)).filter(Boolean);
  const summaryCandidates = Array.from(profile.querySelectorAll('div.xcontrast_txt'));
  const summary = summaryCandidates.map((d) => textContent(d)).find((t) => t.length > 0 && !t.startsWith('Rated:')) || '';

  const metaEl =
    profile.querySelector('span.xgray.xcontrast_txt, span.xgray') ||
    Array.from(profile.querySelectorAll('span.xcontrast_txt')).find((s) => /Rated:/i.test(textContent(s)));
  const meta = parseFfnMetaLine(textContent(metaEl));

  return withCanonicalSourceUrl({
    source: 'ffn',
    sourceUrl: canonicalStoryUrl(storyId, 1),
    externalId: storyId,
    title,
    authors: authors.length ? authors : ['Anonymous'],
    summary,
    language: meta.language,
    tags: [],
    fandoms: fandomFromDoc(doc),
    warnings: [],
    categories: meta.genres,
    characters: charactersFromProfile(profile),
    rating: meta.rating,
    publishedAt: meta.publishedAt,
    updatedAt: meta.updatedAt,
    wordCount: meta.wordCount,
    complete: meta.complete,
    chapters: buildFfnChapterList(optionMapFromDoc(doc), meta.chapters, (n) => canonicalStoryUrl(storyId, n)),
  });
}

async function fetchChapterWithRetry(url: string, chapterNum: number, onWait?: (detail: string) => void): Promise<{ doc: Document; html: string }> {
  let lastError: Error | undefined;
  for (let attempt = 1; attempt <= FFN_CHAPTER_ATTEMPTS; attempt++) {
    try {
      // Shared browser UA via fetchDocument — do not use a custom bot string (Cloudflare 403).
      const parsed = await fetchDocument(url);
      const body = storyBodyHtml(parsed);
      if (!body.trim()) throw new FfnFetchError('empty chapter HTML');
      return { doc: parsed, html: body };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      const status = err instanceof FfnFetchError ? err.status : isFanficFetchError(err) ? err.status : undefined;
      const retryAfterMs = err instanceof FfnFetchError ? err.retryAfterMs : isFanficFetchError(err) ? err.retryAfterMs : undefined;
      // Cloudflare challenges will not clear with retries; fail fast.
      if (isFanficFetchError(err) && err.cloudflareChallenge) throw err;
      if (attempt < FFN_CHAPTER_ATTEMPTS) {
        const waitMs = ffnRetryBackoffMs(attempt, { retryAfterMs });
        onWait?.(ffnRetryWaitMessage(waitMs, chapterNum, status === 429));
        await sleep(waitMs);
      }
    }
  }
  throw lastError || new Error(`Failed to fetch chapter: ${url}`);
}

/**
 * Nest entry: FFN story-page metadata only (no chapter bodies).
 * Prefer this when chapter EPUB comes from FicHub.
 */
export async function scrapeFfnMetadataFromUrl(pageUrl: string, onProgress?: ScrapeProgressFn): Promise<WorkSnapshot> {
  const storyId = storyIdFromUrl(pageUrl);
  const firstUrl = canonicalStoryUrl(storyId, 1);
  onProgress?.('Fetching FFN story metadata…', 2);
  const firstDoc = await fetchDocument(firstUrl);
  return scrapeMetadataFromDoc(firstDoc, storyId);
}

/** Nest entry: scrape FFN work + chapters from a story URL (no browser tab). */
export async function scrapeFfnWorkFromUrl(pageUrl: string, onProgress?: ScrapeProgressFn): Promise<WorkSnapshot> {
  const storyId = storyIdFromUrl(pageUrl);
  const firstUrl = canonicalStoryUrl(storyId, 1);
  onProgress?.('Fetching story page…', 2);
  const firstDoc = await fetchDocument(firstUrl);
  const snapshot = scrapeMetadataFromDoc(firstDoc, storyId);
  const warnings: string[] = [];
  const filled: WorkChapter[] = [];
  let sawRateLimit = false;

  const firstHtml = storyBodyHtml(firstDoc);
  const pending = [...snapshot.chapters];
  if (!pending.length) {
    pending.push({ index: 1, title: 'Chapter 1', url: firstUrl });
  }

  for (let i = 0; i < pending.length; i++) {
    const ch = pending[i]!;
    const total = pending.length;
    const current = i + 1;
    const percent = Math.round((current / total) * 100);
    onProgress?.(chapterProgressDetail(current, total), percent, current, total);
    try {
      let html = ch.index === 1 ? firstHtml : '';
      let doc = firstDoc;
      if (!html) {
        await sleep(FFN_CHAPTER_GAP_MS);
        const fetched = await fetchChapterWithRetry(canonicalStoryUrl(storyId, ch.index), ch.index, (detail) => onProgress?.(detail, percent));
        html = fetched.html;
        doc = fetched.doc;
        const merged = mergeFfnChapterOptions(pending, optionMapFromDoc(doc), (n) => canonicalStoryUrl(storyId, n));
        for (const m of merged) {
          if (!pending.some((p) => p.index === m.index)) pending.push(m);
        }
        const refreshed = pending.find((c) => c.index === ch.index);
        if (refreshed) ch.title = refreshed.title;
      }
      if (!html.trim()) throw new FfnFetchError('empty chapter HTML');
      filled.push({ ...ch, html });
    } catch (err) {
      if (isFfnRateLimited(err)) sawRateLimit = true;
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Chapter ${ch.index}: ${msg}`);
    }
  }

  if (!filled.length) {
    throw new Error(
      ffnIncompleteExportMessage(0, pending.length, {
        rateLimited: sawRateLimit,
      }),
    );
  }
  if (!ffnChapterCoverageComplete(filled, Math.max(pending.length, filled.length)) && filled.length < pending.length) {
    warnings.push(
      ffnIncompleteExportMessage(filled.length, pending.length, {
        rateLimited: sawRateLimit,
        indexes: filled.map((c) => String(c.index)).join(','),
      }),
    );
  }

  snapshot.chapters = filled.sort((a, b) => a.index - b.index);
  if (warnings.length) snapshot.scrapeWarnings = warnings;
  return snapshot;
}
