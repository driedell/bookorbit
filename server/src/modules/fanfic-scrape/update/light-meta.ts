import { parseAo3PublicationDates, parseChaptersStat, parseComplete, parseWordCount } from '../ao3/scrape';
import { parseFfnMetaLine } from '../ffn/meta';
import { canonicalWorkUrl } from '../sites/canonical-url';
import { detectWorkPage } from '../sites/detect';
import { textContent } from '../sites/dom';
import type { WorkSource } from '../sites/types';
import { lightMetaFromAo3Html } from './ao3-light-html';
import type { LightMetaSnapshot } from './types';

type WattpadStoryLight = {
  id: number;
  title?: string;
  completed?: boolean;
  modifyDate?: string;
  createDate?: string;
  length?: number;
  numParts?: number;
  parts?: Array<{
    wordCount?: number;
    createDate?: string;
    modifyDate?: string;
  }>;
};

function wattpadWordCount(story: WattpadStoryLight): number | undefined {
  if (typeof story.length === 'number' && Number.isFinite(story.length) && story.length > 0) {
    return Math.round(story.length);
  }
  const parts = story.parts || [];
  let sum = 0;
  let any = false;
  for (const p of parts) {
    if (typeof p.wordCount === 'number' && Number.isFinite(p.wordCount) && p.wordCount > 0) {
      sum += Math.round(p.wordCount);
      any = true;
    }
  }
  return any && sum > 0 ? sum : undefined;
}

function wattpadLatestChapterDate(story: WattpadStoryLight): string | undefined {
  const partDates = (story.parts || []).flatMap((p) => [p.modifyDate, p.createDate]).filter((d): d is string => Boolean(d && String(d).trim()));
  if (partDates.length) {
    return partDates.reduce((a, b) => (a > b ? a : b));
  }
  return story.modifyDate || story.createDate || undefined;
}

function ao3WorkId(url: string): string {
  const m = url.match(/\/works\/(\d+)/);
  if (!m) throw new Error('Not an AO3 work URL');
  return m[1];
}

function ffnStoryId(url: string): string {
  const m = url.match(/\/s\/(\d+)/);
  if (!m) throw new Error('Not a FanFiction.net story URL');
  return m[1];
}

function wattpadStoryId(url: string): string {
  const story = url.match(/\/story\/(\d+)/);
  if (story) return story[1];
  throw new Error('Wattpad light check needs a /story/{id} URL');
}

/** Light meta from an already-parsed AO3 work/navigate document (stats + index only). */
export function lightMetaFromAo3Document(doc: Document, pageUrl: string): LightMetaSnapshot {
  // Prefer cheerio path when we have serialized HTML; Document path stays stats-only (no chapter scrape).
  const html = typeof doc.documentElement?.outerHTML === 'string' ? doc.documentElement.outerHTML : '';
  if (html.length > 32) {
    return lightMetaFromAo3Html(html, pageUrl);
  }
  const externalId = ao3WorkId(pageUrl);
  const { current } = parseChaptersStat(doc);
  const navigateCount = doc.querySelectorAll('ol.chapter.index li, ol.chapter li, #chapter_index li').length;
  const { updatedAt, publishedAt } = parseAo3PublicationDates(doc);
  const title =
    textContent(doc.querySelector('h2.heading a, h2.heading')) ||
    textContent(doc.querySelector('title'))
      .replace(/\s*[-–|].*$/, '')
      .trim() ||
    'Untitled';
  return {
    source: 'ao3',
    sourceUrl: canonicalWorkUrl('ao3', pageUrl, externalId),
    externalId,
    title,
    chapterCount: Math.max(current ?? 0, navigateCount, 1),
    updatedAt: updatedAt || publishedAt,
    wordCount: parseWordCount(doc),
    complete: parseComplete(doc),
  };
}

/** Light meta from an FFN story profile document. */
export function lightMetaFromFfnDocument(doc: Document, pageUrl: string): LightMetaSnapshot {
  const externalId = ffnStoryId(pageUrl);
  const profile = doc.querySelector('#profile_top');
  if (!profile) {
    throw new Error('FanFiction.net story profile not found');
  }

  const title =
    textContent(profile.querySelector('b.xcontrast_txt, b')) ||
    textContent(doc.querySelector('title')).replace(/\s*\|\s*FanFiction$/i, '') ||
    'Untitled';

  const metaEl =
    profile.querySelector('span.xgray.xcontrast_txt, span.xgray') ||
    Array.from(profile.querySelectorAll('span.xcontrast_txt')).find((s) => /Rated:/i.test(textContent(s)));
  const meta = parseFfnMetaLine(textContent(metaEl));

  const select = doc.querySelector<HTMLSelectElement>("#chap_select, select[name='chapter']");
  const selectCount = select?.options?.length ?? 0;
  const chapterCount = Math.max(meta.chapters || 0, selectCount, 1);

  return {
    source: 'ffn',
    sourceUrl: canonicalWorkUrl('ffn', pageUrl, externalId),
    externalId,
    title,
    chapterCount,
    updatedAt: meta.updatedAt,
    wordCount: meta.wordCount,
    complete: meta.complete,
  };
}

/** Map Wattpad story API JSON → light meta (SW-safe; no DOM). */
export function lightMetaFromWattpadStory(story: WattpadStoryLight): LightMetaSnapshot {
  const externalId = String(story.id);
  const partCount = story.parts?.length ?? story.numParts ?? 0;
  return {
    source: 'wattpad',
    sourceUrl: canonicalWorkUrl('wattpad', `https://www.wattpad.com/story/${externalId}`, externalId),
    externalId,
    title: story.title,
    chapterCount: Math.max(1, partCount),
    updatedAt: wattpadLatestChapterDate(story) || story.modifyDate || story.createDate,
    wordCount: wattpadWordCount(story),
    complete: story.completed,
  };
}

export function sourceFromLinkUrl(linkUrl: string): WorkSource | null {
  return detectWorkPage(linkUrl)?.source ?? null;
}

export function lightMetaFromDocument(source: WorkSource, doc: Document, pageUrl: string): LightMetaSnapshot {
  switch (source) {
    case 'ao3':
      return lightMetaFromAo3Document(doc, pageUrl);
    case 'ffn':
      return lightMetaFromFfnDocument(doc, pageUrl);
    case 'wattpad':
      throw new Error('Wattpad light meta uses JSON API, not HTML document parse');
    case 'royalroad':
      throw new Error('Royal Road light meta is extension-owned; Nest adapters stay unused');
    default: {
      const exhaustive: never = source;
      throw new Error(`Unsupported source: ${String(exhaustive)}`);
    }
  }
}

export { ao3WorkId, ffnStoryId, wattpadStoryId };
