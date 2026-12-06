import { withCanonicalSourceUrl } from '../sites/canonical-url';
import { fetchJson, sleep } from '../sites/dom';
import { chapterProgressDetail, type ScrapeProgressFn } from '../sites/scrape-progress';
import type { WorkChapter, WorkSnapshot } from '../sites/types';
import { parseWattpadPath, storyIdFromPartApi } from './resolve';
import { isSubstantialWattpadPartHtml, normalizeWattpadPartHtml, resolveWattpadTextUrl, storytextUrlForPart, type WattpadTextUrlField } from './text';

type WattpadPart = {
  id: number;
  title?: string;
  createDate?: string;
  modifyDate?: string;
  wordCount?: number;
  text_url?: WattpadTextUrlField;
};

type WattpadStory = {
  id: number;
  title?: string;
  description?: string;
  cover?: string;
  url?: string;
  user?: { name?: string; username?: string };
  completed?: boolean;
  createDate?: string;
  modifyDate?: string;
  language?: { name?: string } | string;
  tags?: string[];
  mature?: boolean;
  length?: number;
  numParts?: number;
  parts?: WattpadPart[];
};

function languageName(raw: WattpadStory['language']): string | undefined {
  if (!raw) return undefined;
  if (typeof raw === 'string') return raw;
  return raw.name;
}

async function resolveStoryId(pageUrl: string): Promise<string> {
  const { pathname } = new URL(pageUrl);
  const parsed = parseWattpadPath(pathname);
  if (parsed.kind === 'story' && parsed.id) return parsed.id;

  if (parsed.kind === 'part' && parsed.id) {
    const part = await fetchJson<{ groupId?: number | string; group_id?: number | string; group?: { id?: number | string } }>(
      `https://www.wattpad.com/api/v3/story_parts/${parsed.id}?fields=${encodeURIComponent('id,groupId,group(id)')}`,
    );
    const gid = storyIdFromPartApi(part);
    if (gid) return gid;
    throw new Error('On a Wattpad chapter URL but could not resolve the parent story. Use a /story/… link.');
  }

  throw new Error('Not a Wattpad story or chapter URL.');
}

async function fetchPartHtml(part: WattpadPart): Promise<string> {
  const candidates = [resolveWattpadTextUrl(part.text_url), storytextUrlForPart(part.id)].filter((u): u is string => Boolean(u));
  let lastError: Error | undefined;
  for (const url of candidates) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'BookOrbitFanficScrape/1.0 (+https://github.com/bookorbit/bookorbit)',
          Accept: 'text/html,application/xhtml+xml,*/*',
        },
      });
      if (!res.ok) throw new Error(`storytext ${res.status}`);
      const html = normalizeWattpadPartHtml(await res.text());
      if (isSubstantialWattpadPartHtml(html)) return html;
      lastError = new Error('insubstantial storytext');
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError || new Error(`Failed to fetch Wattpad part ${part.id}`);
}

/** Nest entry: Wattpad API scrape (public works; no browser DOM fallback). */
export async function scrapeWattpadWorkFromUrl(pageUrl: string, onProgress?: ScrapeProgressFn): Promise<WorkSnapshot> {
  const storyId = await resolveStoryId(pageUrl);

  onProgress?.('Fetching Wattpad story…', 2);
  const fields = [
    'id',
    'title',
    'description',
    'cover',
    'url',
    'user(name,username)',
    'completed',
    'createDate',
    'modifyDate',
    'language',
    'tags',
    'mature',
    'length',
    'numParts',
    'parts(id,title,createDate,modifyDate,wordCount,text_url(text))',
  ].join(',');
  const story = await fetchJson<WattpadStory>(`https://www.wattpad.com/api/v3/stories/${storyId}?fields=${encodeURIComponent(fields)}`);

  const parts = story.parts ?? [];
  if (!parts.length) throw new Error('Wattpad story has no parts.');

  const chapters: WorkChapter[] = [];
  const warnings: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const current = i + 1;
    const total = parts.length;
    const percent = Math.round((current / total) * 100);
    onProgress?.(chapterProgressDetail(current, total), percent, current, total);
    try {
      if (i > 0) await sleep(350);
      const html = await fetchPartHtml(part);
      chapters.push({
        index: current,
        title: part.title?.trim() || `Part ${current}`,
        url: `https://www.wattpad.com/${part.id}`,
        html,
      });
    } catch (err) {
      warnings.push(`Part ${part.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (!chapters.length) throw new Error('Wattpad scrape produced no chapter HTML.');

  const sourceUrl = story.url || `https://www.wattpad.com/story/${story.id}`;
  return withCanonicalSourceUrl({
    source: 'wattpad',
    sourceUrl,
    externalId: String(story.id),
    title: story.title?.trim() || 'Untitled',
    authors: story.user?.name || story.user?.username ? [story.user.name || story.user.username!] : ['Anonymous'],
    summary: story.description?.trim() || '',
    language: languageName(story.language),
    tags: story.tags ?? [],
    fandoms: [],
    warnings: [],
    rating: story.mature ? 'Mature' : undefined,
    coverUrl: story.cover,
    publishedAt: story.createDate,
    updatedAt: story.modifyDate,
    wordCount: story.length && story.length > 0 ? story.length : undefined,
    complete: story.completed,
    chapters,
    scrapeWarnings: warnings.length ? warnings : undefined,
  });
}
