import { canonicalWorkUrl } from '../sites/canonical-url';
import type { LightMetaSnapshot } from '../update/types';
import type { FicHubEpubApiResponse } from './fichub.types';

function storyIdFromUrl(url: string): string | undefined {
  try {
    return new URL(url).pathname.match(/\/s\/(\d+)/)?.[1];
  } catch {
    return undefined;
  }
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

/** Map FicHub `/api/v0/epub` JSON meta → light-meta (no EPUB bytes). */
export function lightMetaFromFicHub(api: FicHubEpubApiResponse, ficUrl: string): LightMetaSnapshot {
  const externalId = storyIdFromUrl(api.meta?.source || ficUrl) || storyIdFromUrl(ficUrl) || api.meta?.rawExtendedMeta?.id || 'unknown';
  return {
    source: 'ffn',
    sourceUrl: canonicalWorkUrl('ffn', ficUrl, externalId),
    externalId,
    title: api.meta?.title?.trim() || undefined,
    chapterCount: parseChapterCount(api),
    updatedAt: api.meta?.updated,
    wordCount: parseWordCount(api),
    complete: parseComplete(api),
  };
}
