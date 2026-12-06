import { withCanonicalSourceUrl } from '../sites/canonical-url';
import { chapterProgressDetail, type ScrapeProgressFn } from '../sites/scrape-progress';
import { applySeriesMembership } from '../sites/series-membership';
import type { WorkChapter, WorkSnapshot } from '../sites/types';
import { fetchDocument } from '../sites/dom';
import {
  extractChapterTitle,
  extractDocumentChapterBody,
  extractDocumentChapterNotesAfter,
  extractDocumentChapterNotesBefore,
  extractDocumentChapterSummary,
  extractWorkPrefaceSummaryText,
  parseFullWorkChapters,
  selectChapterBlocks,
  textContent,
} from './chapter-dom';
import { withAo3FetchParams } from './fetch-url';
import { scrapeAo3SeriesFull, seriesIdFromPath, type Ao3SeriesSnapshot } from './series';

function metaDd(doc: Document, groupClass: string): Element | null {
  const dt = doc.querySelector(`dl.work.meta dt.${groupClass}, .work.meta dt.${groupClass}`);
  return dt?.nextElementSibling ?? null;
}

function tagsFromDd(dd: Element | null): string[] {
  if (!dd) return [];
  return Array.from(dd.querySelectorAll('a.tag'))
    .map((a) => textContent(a))
    .filter(Boolean);
}

/**
 * AO3 word count from Stats `dd.words`.
 *
 * Important: only read `dd.words`. Broad `.words` selectors match `dt.words`
 * ("Words:") first in document order and yield NaN after parse.
 */
export function parseWordCount(doc: Document): number | undefined {
  const wordsDd =
    doc.querySelector('dl.stats dd.words') ||
    doc.querySelector('dd.stats dl.stats dd.words') ||
    doc.querySelector('.work.meta dd.words') ||
    doc.querySelector('dd.words');
  const raw = textContent(wordsDd).replace(/,/g, '').replace(/\s+/g, '');
  // Digits only — ignore leftover labels if a non-dd node ever slips through.
  const m = raw.match(/(\d+)/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * AO3 completion from Chapters `current/total` (e.g. 5/5, 3/?, 1/1).
 *
 * Important: only read `dd.chapters` / `dd.status`. Broad `.chapters` selectors match
 * `dt.chapters` ("Chapters:") first in document order and hide the real counts.
 *
 * Completed works often use `<dt class="status">Completed:</dt><dd>YYYY-MM-DD</dd>`.
 */
export function parseComplete(doc: Document): boolean | undefined {
  const chaptersDd =
    doc.querySelector('dl.stats dd.chapters') ||
    doc.querySelector('dd.stats dl.stats dd.chapters') ||
    doc.querySelector('.work.meta dd.chapters') ||
    doc.querySelector('dd.chapters');
  const raw = textContent(chaptersDd).replace(/,/g, '');
  if (raw) {
    // Allow nested links ("<a>5</a>/5" → "5/5"); do not require whole-string match.
    const m = raw.match(/(\d+)\s*\/\s*(\d+|\?)/);
    if (m) {
      if (m[2] === '?') return false;
      return m[1] === m[2];
    }
  }

  // Finished works label the date row as "Completed:" (dd holds the date, not the word).
  const statusDt =
    doc.querySelector('dl.stats dt.status') ||
    doc.querySelector('dd.stats dl.stats dt.status') ||
    doc.querySelector('.work.meta dt.status') ||
    doc.querySelector('dt.status');
  if (/^completed:?$/i.test(textContent(statusDt))) return true;

  const statusDd =
    doc.querySelector('dl.stats dd.status') ||
    doc.querySelector('dd.stats dl.stats dd.status') ||
    doc.querySelector('.work.meta dd.status') ||
    doc.querySelector('dd.status');
  if (/^completed$/i.test(textContent(statusDd))) return true;
  return undefined;
}

/**
 * AO3 work start (`dd.published`) vs latest chapter activity.
 * WIP: `<dt class="status">Updated:</dt><dd class="status">YYYY-MM-DD</dd>`
 * Done: `<dt class="status">Completed:</dt><dd class="status">YYYY-MM-DD</dd>`
 * Prefer those over the first-chapter Published date for BookOrbit published*.
 */
export function parseAo3PublicationDates(doc: Document): {
  publishedAt?: string;
  updatedAt?: string;
} {
  const publishedAt =
    textContent(
      doc.querySelector('dl.stats dd.published') || doc.querySelector('dd.stats dl.stats dd.published') || doc.querySelector('dd.published'),
    ) || undefined;

  const updatedOnly =
    textContent(doc.querySelector('dl.stats dd.updated') || doc.querySelector('dd.stats dl.stats dd.updated') || doc.querySelector('dd.updated')) ||
    undefined;

  const statusDt = textContent(
    doc.querySelector('dl.stats dt.status') || doc.querySelector('dd.stats dl.stats dt.status') || doc.querySelector('dt.status'),
  );
  const statusDd =
    textContent(doc.querySelector('dl.stats dd.status') || doc.querySelector('dd.stats dl.stats dd.status') || doc.querySelector('dd.status')) ||
    undefined;

  let updatedAt = updatedOnly;
  if (!updatedAt && statusDd && /^(updated|completed):?$/i.test(statusDt)) {
    updatedAt = statusDd;
  }

  return { publishedAt, updatedAt };
}

function parseSeries(doc: Document): { seriesName?: string; seriesIndex?: string } {
  const dd = metaDd(doc, 'series');
  if (!dd) return {};
  const link = dd.querySelector('a');
  const seriesName = textContent(link) || undefined;
  const positionText = textContent(dd);
  const m = positionText.match(/Part\s+(\d+(?:\.\d+)?)\b/i);
  return {
    seriesName,
    seriesIndex: m?.[1],
  };
}

function workIdFromUrl(url: string): string {
  const m = url.match(/\/works\/(\d+)/);
  if (!m) throw new Error('Not an AO3 work URL');
  return m[1];
}

function canonicalWorkUrl(workId: string): string {
  return `https://archiveofourown.org/works/${workId}`;
}

/** Posted chapter total from Stats `dd.chapters` (`17/?` or `5/5`). */
export function parseChaptersStat(doc: Document): { current?: number; total?: number } {
  const chaptersDd =
    doc.querySelector('dl.stats dd.chapters') ||
    doc.querySelector('dd.stats dl.stats dd.chapters') ||
    doc.querySelector('.work.meta dd.chapters') ||
    doc.querySelector('dd.chapters');
  const raw = textContent(chaptersDd).replace(/,/g, '');
  const m = raw.match(/(\d+)\s*\/\s*(\d+|\?)/);
  if (!m) return {};
  const current = Number(m[1]);
  const total = m[2] === '?' ? undefined : Number(m[2]);
  return {
    current: Number.isFinite(current) ? current : undefined,
    total: typeof total === 'number' && Number.isFinite(total) ? total : undefined,
  };
}

function discoverChapters(doc: Document, workId: string): WorkChapter[] {
  const select = doc.querySelector<HTMLSelectElement>('#selected_id, #chapter_index select');
  if (select && select.options.length > 0) {
    const fromSelect = Array.from(select.options)
      .filter((opt) => opt.value)
      .map((opt, i) => {
        const value = opt.value;
        const url = value.startsWith('http')
          ? value
          : value.includes('/chapters/')
            ? `https://archiveofourown.org${value.startsWith('/') ? '' : '/'}${value}`
            : `https://archiveofourown.org/works/${workId}/chapters/${value}`;
        const label = textContent(opt) || `Chapter ${i + 1}`;
        const title = label.replace(/^\d+\.\s*/, '');
        return { index: i + 1, title, url };
      });
    if (fromSelect.length > 0) return fromSelect;
  }

  const chapterLinks = Array.from(doc.querySelectorAll<HTMLAnchorElement>('ol.chapter.index a, #chapter_index a'));
  if (chapterLinks.length) {
    return chapterLinks.map((a, i) => ({
      index: i + 1,
      title: textContent(a) || `Chapter ${i + 1}`,
      url: a.href,
    }));
  }

  // view_full_work pages often omit the chapter <select>; use chapter blocks instead.
  const blocks = selectChapterBlocks(doc);
  if (blocks.length > 1) {
    return blocks.map((block, i) => {
      const id = block.getAttribute('id') || '';
      const numMatch = id.match(/chapter-(\d+)/i);
      const index = numMatch ? Number(numMatch[1]) : i + 1;
      return {
        index,
        title: extractChapterTitle(block, `Chapter ${index}`),
        url: canonicalWorkUrl(workId),
      };
    });
  }

  return [
    {
      index: 1,
      title: textContent(doc.querySelector('.chapter .title, h3.title')) || 'Chapter 1',
      url: canonicalWorkUrl(workId),
    },
  ];
}

function extractChapterFromDoc(doc: Document, fallbackTitle: string, index: number, url: string): WorkChapter {
  const html = extractDocumentChapterBody(doc);
  if (!html.trim()) {
    throw new Error(`Empty chapter body for chapter ${index}`);
  }
  const titleEl = doc.querySelector('.chapter.preface h3.title, .chapter h3.title, h3.title');
  let title = textContent(titleEl) || fallbackTitle;
  title = title.replace(/^Chapter\s+\d+:\s*/i, '').trim() || fallbackTitle;
  return {
    index,
    title,
    url,
    html,
    summaryHtml: extractDocumentChapterSummary(doc) || undefined,
    notesBeforeHtml: extractDocumentChapterNotesBefore(doc) || undefined,
    notesAfterHtml: extractDocumentChapterNotesAfter(doc) || undefined,
  };
}

export function scrapeWorkMetadataFromDocument(doc: Document, pageUrl: string): WorkSnapshot {
  const externalId = workIdFromUrl(pageUrl);
  const title = textContent(doc.querySelector('h2.title.heading, .work.meta + .preface h2.title, h2.title')) || 'Untitled';
  const authors = Array.from(doc.querySelectorAll('a[rel="author"]'))
    .map((a) => textContent(a))
    .filter(Boolean);
  // Work preface only — later chapter pages often omit this (or only have chapter summaries).
  const summary = extractWorkPrefaceSummaryText(doc);
  const language = textContent(metaDd(doc, 'language')) || undefined;
  const rating = tagsFromDd(metaDd(doc, 'rating'))[0];
  const warnings = tagsFromDd(metaDd(doc, 'warning'));
  const fandoms = tagsFromDd(metaDd(doc, 'fandom'));
  const categories = tagsFromDd(metaDd(doc, 'category'));
  const relationships = tagsFromDd(metaDd(doc, 'relationship'));
  const characters = tagsFromDd(metaDd(doc, 'character'));
  const additionalTags = tagsFromDd(metaDd(doc, 'freeform'));
  const { publishedAt, updatedAt } = parseAo3PublicationDates(doc);
  const series = parseSeries(doc);
  const chapters = discoverChapters(doc, externalId);

  return withCanonicalSourceUrl({
    source: 'ao3',
    sourceUrl: canonicalWorkUrl(externalId),
    externalId,
    title,
    authors: authors.length ? authors : ['Anonymous'],
    summary,
    language,
    tags: additionalTags,
    fandoms,
    warnings,
    categories,
    relationships,
    characters,
    rating,
    seriesName: series.seriesName,
    seriesIndex: series.seriesIndex,
    publishedAt,
    updatedAt,
    wordCount: parseWordCount(doc),
    complete: parseComplete(doc),
    chapters,
  });
}

/** Fill work synopsis from the canonical work page when the current chapter DOM lacks it. */
async function ensureWorkLevelSummary(snapshot: WorkSnapshot): Promise<void> {
  if (snapshot.summary.trim()) return;
  try {
    const workDoc = await fetchDocument(withAo3FetchParams(snapshot.sourceUrl));
    const summary = extractWorkPrefaceSummaryText(workDoc);
    if (summary) snapshot.summary = summary;
  } catch {
    // Leave empty; Send still works without description.
  }
}

export async function scrapeWorkMetadata(): Promise<WorkSnapshot> {
  const snapshot = scrapeWorkMetadataFromDocument(document, location.href);
  await ensureWorkLevelSummary(snapshot);
  return snapshot;
}

/**
 * Map full-work chapter bodies onto the snapshot and emit Send-style chapter ticks
 * so Pull / popup UIs can show gathering progress (current/total + detail).
 */
function assignFullWorkChapters(
  snapshot: WorkSnapshot,
  withBodies: Array<{
    index: number;
    title: string;
    html: string;
    summaryHtml?: string;
    notesBeforeHtml?: string;
    notesAfterHtml?: string;
  }>,
  onProgress?: ScrapeProgressFn,
): void {
  const total = withBodies.length;
  snapshot.chapters = withBodies.map((c, i) => {
    const current = i + 1;
    const percent = Math.round((current / total) * 100);
    onProgress?.(chapterProgressDetail(current, total), percent, current, total);
    const meta = snapshot.chapters[i] ?? snapshot.chapters.find((m) => m.index === c.index);
    return {
      index: current,
      title: c.title || meta?.title || `Chapter ${current}`,
      url: meta?.url || snapshot.sourceUrl,
      html: c.html,
      summaryHtml: c.summaryHtml || undefined,
      notesBeforeHtml: c.notesBeforeHtml || undefined,
      notesAfterHtml: c.notesAfterHtml || undefined,
    };
  });
}

export async function scrapeWorkWithChaptersFromDocument(
  doc: Document,
  pageUrl: string,
  onProgress?: ScrapeProgressFn,
  liveDoc?: Document | null,
): Promise<WorkSnapshot> {
  const snapshot = scrapeWorkMetadataFromDocument(doc, pageUrl);
  const live = liveDoc ?? null;
  const stats = parseChaptersStat(doc);
  const expectedFromStats = stats.current && stats.current > 1 ? stats.current : undefined;

  // Always try full-work parse. view_full_work pages often have no chapter <select>, so
  // discoverChapters alone can under-count as 1 even when 17 chapter blocks are in the DOM.
  try {
    const alreadyFull = /(?:\?|&)view_full_work=true(?:&|$)/i.test(pageUrl) || selectChapterBlocks(doc).length > 1;
    let fullDoc = alreadyFull ? doc : null;
    const expectedHint = Math.max(snapshot.chapters.length, expectedFromStats ?? 0, selectChapterBlocks(doc).length);
    if (!fullDoc) {
      onProgress?.('Fetching full work…', 5, 0, expectedHint || undefined);
      const fullUrl = withAo3FetchParams(snapshot.sourceUrl, { viewFullWork: true });
      fullDoc = await fetchDocument(fullUrl);
    } else {
      onProgress?.('Parsing full work…', 5, 0, expectedHint || undefined);
    }

    if (!snapshot.summary.trim()) {
      snapshot.summary = extractWorkPrefaceSummaryText(fullDoc);
    }
    if (typeof snapshot.complete !== 'boolean') {
      const fromFull = parseComplete(fullDoc);
      if (typeof fromFull === 'boolean') snapshot.complete = fromFull;
    }

    // Refresh chapter list from the full-work DOM (select / blocks / stats).
    const refreshed = discoverChapters(fullDoc, snapshot.externalId);
    if (refreshed.length > snapshot.chapters.length) {
      snapshot.chapters = refreshed;
    }

    const parsed = parseFullWorkChapters(fullDoc);
    const withBodies = parsed.filter((c) => c.html.trim());
    const expected = Math.max(snapshot.chapters.length, expectedFromStats ?? 0, parseChaptersStat(fullDoc).current ?? 0, withBodies.length);

    // Accept full-work HTML when it covers every expected chapter (or all discovered bodies).
    if (withBodies.length >= 2 && withBodies.length >= expected) {
      assignFullWorkChapters(snapshot, withBodies, onProgress);
      await ensureWorkLevelSummary(snapshot);
      onProgress?.('Chapters loaded from full work', 100, snapshot.chapters.length, snapshot.chapters.length);
      return snapshot;
    }
    if (withBodies.length >= 2 && withBodies.length === parsed.length && withBodies.length >= snapshot.chapters.length) {
      assignFullWorkChapters(snapshot, withBodies, onProgress);
      await ensureWorkLevelSummary(snapshot);
      onProgress?.('Chapters loaded from full work', 100, snapshot.chapters.length, snapshot.chapters.length);
      return snapshot;
    }
    // Single-chapter works: one body is enough.
    if (expected <= 1 && withBodies.length === 1) {
      assignFullWorkChapters(snapshot, withBodies, onProgress);
      await ensureWorkLevelSummary(snapshot);
      onProgress?.('Chapters loaded from full work', 100, 1, 1);
      return snapshot;
    }
  } catch {
    // Fall through to per-chapter fetch
  }

  await ensureWorkLevelSummary(snapshot);

  const filled: WorkChapter[] = [];
  for (let i = 0; i < snapshot.chapters.length; i++) {
    const ch = snapshot.chapters[i];
    const current = i + 1;
    const total = snapshot.chapters.length;
    const percent = Math.round((current / total) * 100);
    onProgress?.(chapterProgressDetail(current, total), percent, current, total);

    if (live) {
      const pathMatch = pageUrl.match(/\/chapters\/(\d+)/);
      const chapterIdFromUrl = ch.url.match(/\/chapters\/(\d+)/)?.[1];
      const onThisChapter =
        snapshot.chapters.length === 1 ||
        (pathMatch && chapterIdFromUrl && pathMatch[1] === chapterIdFromUrl) ||
        (i === 0 && /\/works\/\d+\/?$/.test(new URL(pageUrl).pathname) && !pageUrl.includes('/chapters/'));

      if (onThisChapter) {
        const html = extractDocumentChapterBody(live);
        if (html.trim()) {
          filled.push({
            ...ch,
            title: extractChapterTitle(live.body, ch.title),
            html,
            summaryHtml: extractDocumentChapterSummary(live) || undefined,
            notesBeforeHtml: extractDocumentChapterNotesBefore(live) || undefined,
            notesAfterHtml: extractDocumentChapterNotesAfter(live) || undefined,
          });
          if (i < snapshot.chapters.length - 1) {
            await new Promise((r) => setTimeout(r, 250));
          }
          continue;
        }
      }
    }

    const chapterDoc = await fetchDocument(withAo3FetchParams(ch.url));
    filled.push(extractChapterFromDoc(chapterDoc, ch.title, ch.index, ch.url));
    if (i < snapshot.chapters.length - 1) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  snapshot.chapters = filled;
  return snapshot;
}

export async function scrapeWorkWithChapters(includeChapterHtml = true, onProgress?: ScrapeProgressFn): Promise<WorkSnapshot> {
  if (!includeChapterHtml) return scrapeWorkMetadata();
  return scrapeWorkWithChaptersFromDocument(document, location.href, onProgress, document);
}

export async function scrapeSeriesMetadata(): Promise<Ao3SeriesSnapshot> {
  const seriesId = seriesIdFromPath(location.pathname);
  if (!seriesId) throw new Error('Not on an AO3 series page');
  const seriesUrl = `https://archiveofourown.org/series/${seriesId}`;
  return scrapeAo3SeriesFull(document, seriesUrl, seriesId, async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to fetch series page (${res.status})`);
    return res.text();
  });
}

export async function scrapeSeriesWithWorks(onProgress?: ScrapeProgressFn): Promise<{ series: Ao3SeriesSnapshot; works: WorkSnapshot[] }> {
  const series = await scrapeSeriesMetadata();
  const works: WorkSnapshot[] = [];
  const total = series.works.length;

  for (let i = 0; i < total; i++) {
    const ref = series.works[i];
    const base = Math.round((i / total) * 100);
    onProgress?.(`Series work ${i + 1}/${total}: ${ref.title}`, base);
    try {
      const doc = await fetchDocument(ref.url);
      const snap = await scrapeWorkWithChaptersFromDocument(
        doc,
        ref.url,
        (detail, percent, current, chapterTotal) => {
          const chapterPct = typeof percent === 'number' ? percent : 0;
          const overall = Math.round(((i + chapterPct / 100) / total) * 100);
          onProgress?.(`Series work ${i + 1}/${total}: ${detail}`, overall, current, chapterTotal);
        },
        null,
      );
      // Always stamp from the series listing — do not rely on per-work page series parse
      // (works 2+ sometimes omit/blank Part N in fetched HTML; mutations can also be lost).
      const stamped = applySeriesMembership(
        withCanonicalSourceUrl({
          ...snap,
          sourceUrl: canonicalWorkUrl(ref.workId),
          externalId: ref.workId,
        }),
        series.seriesName,
        ref.seriesIndex,
      );
      if (!stamped.seriesName || !stamped.seriesIndex) {
        throw new Error(`Series membership missing after stamp for “${ref.title}” (index ${ref.seriesIndex}).`);
      }
      works.push(stamped);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed on series work ${i + 1}/${total} (“${ref.title}”): ${msg}`, { cause: err });
    }
    if (i < total - 1) await new Promise((r) => setTimeout(r, 400));
  }

  onProgress?.(`Loaded ${works.length} series works`, 100);
  return { series, works };
}
