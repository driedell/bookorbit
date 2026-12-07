import { withCanonicalSourceUrl } from '../sites/canonical-url';
import type { WorkChapter, WorkSnapshot } from '../sites/types';
import type { FicHubEpubApiResponse } from './fichub.types';

function storyIdFromUrl(url: string): string | undefined {
  try {
    return new URL(url).pathname.match(/\/s\/(\d+)/)?.[1];
  } catch {
    return undefined;
  }
}

function chapterUrl(storyId: string, index: number): string {
  return `https://www.fanfiction.net/s/${storyId}/${index}/`;
}

function parseWordCount(api: FicHubEpubApiResponse): number | undefined {
  if (typeof api.meta?.words === 'number' && Number.isFinite(api.meta.words) && api.meta.words > 0) {
    return Math.round(api.meta.words);
  }
  const raw = api.meta?.rawExtendedMeta?.words;
  if (raw) {
    const n = Number(String(raw).replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return undefined;
}

function parseChapterCount(api: FicHubEpubApiResponse): number {
  if (typeof api.meta?.chapters === 'number' && api.meta.chapters > 0) return Math.round(api.meta.chapters);
  const raw = api.meta?.rawExtendedMeta?.chapters;
  if (raw) {
    // FFN often stores "31/31" or "12/-"
    const head = String(raw).split('/')[0]?.replace(/,/g, '');
    const n = Number(head);
    if (Number.isFinite(n) && n > 0) return Math.round(n);
  }
  return 1;
}

function parseComplete(api: FicHubEpubApiResponse): boolean | undefined {
  const status = api.meta?.status?.trim().toLowerCase();
  if (!status) return undefined;
  if (status.includes('complete')) return true;
  if (status.includes('progress') || status.includes('incomplete')) return false;
  return undefined;
}

function genresFromApi(api: FicHubEpubApiResponse): string[] {
  const raw = api.meta?.rawExtendedMeta?.genres?.trim();
  if (!raw) return [];
  return raw
    .split(/[/,&]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function charactersFromApi(api: FicHubEpubApiResponse): string[] {
  const raw = api.meta?.rawExtendedMeta?.characters?.trim();
  if (!raw) return [];
  return raw
    .split(/[,&]/)
    .map((s) => s.trim())
    .filter((s) => s && s !== ']')
    .map((s) => s.replace(/^\[|\]$/g, '').trim())
    .filter(Boolean);
}

function fandomFromApi(api: FicHubEpubApiResponse): string[] {
  const raw = api.meta?.rawExtendedMeta?.raw_fandom?.trim();
  return raw ? [raw] : [];
}

/**
 * Degraded WorkSnapshot when Nest FFN page scrape is blocked but FicHub EPUB succeeded.
 * Prefer Nest `scrapeFfnMetadataFromUrl` whenever that path works.
 */
export function snapshotFromFicHubMeta(api: FicHubEpubApiResponse, ficUrl: string): WorkSnapshot {
  const storyId = storyIdFromUrl(api.meta?.source || ficUrl) || storyIdFromUrl(ficUrl) || api.meta?.rawExtendedMeta?.id || 'unknown';
  const chapterCount = parseChapterCount(api);
  const chapters: WorkChapter[] = [];
  for (let i = 1; i <= chapterCount; i++) {
    chapters.push({
      index: i,
      title: `Chapter ${i}`,
      url: chapterUrl(storyId, i),
    });
  }

  return withCanonicalSourceUrl({
    source: 'ffn' as const,
    sourceUrl: chapterUrl(storyId, 1),
    externalId: storyId,
    title: api.meta?.title?.trim() || 'Untitled',
    authors: api.meta?.author?.trim() ? [api.meta.author.trim()] : ['Anonymous'],
    summary: api.meta?.description?.trim() || '',
    language: api.meta?.rawExtendedMeta?.language?.trim() || undefined,
    tags: [],
    fandoms: fandomFromApi(api),
    warnings: [],
    categories: genresFromApi(api),
    characters: charactersFromApi(api),
    rating: api.meta?.rawExtendedMeta?.rated?.trim() || undefined,
    publishedAt: api.meta?.created,
    updatedAt: api.meta?.updated,
    wordCount: parseWordCount(api),
    complete: parseComplete(api),
    chapters,
    scrapeWarnings: ['Metadata fields taken from FicHub export response (Nest FFN page scrape unavailable).'],
  });
}
