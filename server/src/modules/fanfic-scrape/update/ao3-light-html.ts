import * as cheerio from 'cheerio';

import { canonicalWorkUrl } from '../sites/canonical-url';
import type { LightMetaSnapshot } from './types';

function ao3WorkId(url: string): string {
  const m = url.match(/\/works\/(\d+)/);
  if (!m) throw new Error('Not an AO3 work URL');
  return m[1]!;
}

function text($: cheerio.CheerioAPI, sel: string): string {
  return $(sel).first().text().replace(/\s+/g, ' ').trim();
}

/**
 * Fast AO3 light-meta parse via cheerio (no JSDOM, no full chapter discovery).
 * Accepts either `/works/{id}` preface HTML or the small `/navigate` index page.
 */
export function lightMetaFromAo3Html(html: string, pageUrl: string): LightMetaSnapshot {
  const $ = cheerio.load(html);
  const externalId = ao3WorkId(pageUrl);

  const chaptersRaw = text($, 'dl.stats dd.chapters, dd.stats dl.stats dd.chapters, .work.meta dd.chapters, dd.chapters').replace(/,/g, '');
  const chaptersMatch = chaptersRaw.match(/(\d+)\s*\/\s*(\d+|\?)/);
  const statsCurrent = chaptersMatch ? Number(chaptersMatch[1]) : undefined;

  const navigateCount = $('ol.chapter.index li, ol.chapter li, #chapter_index li, ol[class*="chapter"] li').length;

  const chapterCount = Math.max(Number.isFinite(statsCurrent) ? (statsCurrent as number) : 0, navigateCount, 1);

  const wordsRaw = text($, 'dl.stats dd.words, dd.stats dl.stats dd.words, .work.meta dd.words, dd.words').replace(/,/g, '');
  const wordsMatch = wordsRaw.match(/(\d+)/);
  const wordCount = wordsMatch ? Number(wordsMatch[1]) : undefined;

  const publishedAt = text($, 'dl.stats dd.published, dd.published') || undefined;
  const updatedOnly = text($, 'dl.stats dd.updated, dd.updated') || undefined;
  const statusDt = text($, 'dl.stats dt.status, dt.status');
  const statusDd = text($, 'dl.stats dd.status, dd.status') || undefined;
  let updatedAt = updatedOnly;
  if (!updatedAt && statusDd && /^(updated|completed):?$/i.test(statusDt)) {
    updatedAt = statusDd;
  }

  let complete: boolean | undefined;
  if (chaptersMatch) {
    complete = chaptersMatch[2] === '?' ? false : chaptersMatch[1] === chaptersMatch[2];
  } else if (/^completed:?$/i.test(statusDt)) {
    complete = true;
  }

  const rawTitle =
    text($, 'h2.heading a, h2.heading') ||
    text($, 'title')
      .replace(/\s*[-–|].*$/, '')
      .trim() ||
    'Untitled';
  // Navigate pages title as "Chapter Index for {Work} by {Author}".
  const indexTitle = rawTitle.match(/^Chapter Index for (.+?)(?: by .+)?$/i);
  const title = (indexTitle?.[1] || rawTitle).trim() || 'Untitled';

  return {
    source: 'ao3',
    sourceUrl: canonicalWorkUrl('ao3', pageUrl, externalId),
    externalId,
    title,
    chapterCount,
    updatedAt: updatedAt || publishedAt,
    wordCount: Number.isFinite(wordCount) && (wordCount as number) > 0 ? wordCount : undefined,
    complete,
  };
}
