import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { withAo3FetchParams } from './ao3/fetch-url';
import { scrapeWorkWithChaptersFromDocument } from './ao3/scrape';
import { scrapeFfnWorkFromUrl } from './ffn/server-scrape';
import { SUPPORTED_FANFIC_SITES_HELP } from './metadata/desired-fields';
import { canonicalizeFanficUrl, withCanonicalSourceUrl } from './sites/canonical-url';
import { detectWorkPage } from './sites/detect';
import { fetchDocument, fetchJson } from './sites/dom';
import { FanficFetchError, isRateLimitedError } from './sites/fetch-error';
import { mapScrapeError } from './sites/map-scrape-error';
import type { ScrapeProgressFn } from './sites/scrape-progress';
import type { WorkSnapshot, WorkSource } from './sites/types';
import { lightMetaFromAo3Document, lightMetaFromFfnDocument, lightMetaFromWattpadStory, sourceFromLinkUrl } from './update/light-meta';
import { LIGHT_META_FETCH_ATTEMPTS, LIGHT_META_FETCH_TIMEOUT_MS, LIGHT_META_MAX_WAIT_MS, fetchWithUpdatePoliteness } from './update/politeness';
import type { LightMetaSnapshot } from './update/types';
import { parseWattpadPath, storyIdFromPartApi } from './wattpad/resolve';
import { scrapeWattpadWorkFromUrl } from './wattpad/server-scrape';

@Injectable()
export class FanficSiteAdapterService {
  private readonly logger = new Logger(FanficSiteAdapterService.name);

  requireSupportedSource(url: string): WorkSource {
    const source = sourceFromLinkUrl(url) ?? detectWorkPage(url)?.source ?? null;
    if (!source) {
      throw new BadRequestException(`${SUPPORTED_FANFIC_SITES_HELP} Unsupported URL: ${url.trim() || '(empty)'}`);
    }
    return source;
  }

  /** Canonical work/chapter-1 URL used for fetch + Link field. */
  resolveFetchUrl(url: string): { source: WorkSource; fetchUrl: string } {
    const source = this.requireSupportedSource(url);
    return { source, fetchUrl: canonicalizeFanficUrl(url) };
  }

  async fetchLightMeta(url: string): Promise<LightMetaSnapshot> {
    const { source, fetchUrl } = this.resolveFetchUrl(url);
    const event = 'fanfic_scrape.light_meta';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] source=${source} url="${sanitizeLogValue(fetchUrl)}" - light meta started`);
    try {
      let meta: LightMetaSnapshot;
      if (source === 'wattpad') {
        meta = await this.wattpadLightMeta(url);
      } else if (source === 'ao3') {
        const doc = await this.fetchDocumentPolite(withAo3FetchParams(fetchUrl), undefined, { light: true });
        meta = lightMetaFromAo3Document(doc, fetchUrl);
      } else {
        const doc = await this.fetchDocumentPolite(fetchUrl, undefined, { light: true });
        meta = lightMetaFromFfnDocument(doc, fetchUrl);
      }
      this.logger.log(
        `[${event}] [end] source=${source} chapterCount=${meta.chapterCount} durationMs=${Date.now() - startedAt} - light meta completed`,
      );
      return meta;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] source=${source} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - light meta failed`,
      );
      mapScrapeError(error);
    }
  }

  async scrapeFullWork(url: string, onProgress?: ScrapeProgressFn): Promise<WorkSnapshot> {
    const { source, fetchUrl } = this.resolveFetchUrl(url);
    const event = 'fanfic_scrape.full';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] source=${source} url="${sanitizeLogValue(fetchUrl)}" - full scrape started`);
    try {
      let snapshot: WorkSnapshot;
      if (source === 'ao3') {
        onProgress?.('Fetching work page…', 2);
        // view_adult is required without browser cookies; view_full_work loads every chapter body.
        const fullUrl = withAo3FetchParams(fetchUrl, { viewFullWork: true });
        const doc = await this.fetchDocumentPolite(fullUrl, onProgress);
        snapshot = await scrapeWorkWithChaptersFromDocument(doc, fullUrl, onProgress, null);
      } else if (source === 'ffn') {
        snapshot = await scrapeFfnWorkFromUrl(fetchUrl, onProgress);
      } else {
        snapshot = await scrapeWattpadWorkFromUrl(url, onProgress);
      }
      snapshot = withCanonicalSourceUrl(snapshot);
      this.logger.log(
        `[${event}] [end] source=${source} chapters=${snapshot.chapters.length} durationMs=${Date.now() - startedAt} - full scrape completed`,
      );
      return snapshot;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] source=${source} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - full scrape failed`,
      );
      mapScrapeError(error);
    }
  }

  private async fetchDocumentPolite(url: string, onProgress?: ScrapeProgressFn, opts?: { light?: boolean }): Promise<Document> {
    const light = opts?.light === true;
    return fetchWithUpdatePoliteness(() => fetchDocument(url, light ? { signal: AbortSignal.timeout(LIGHT_META_FETCH_TIMEOUT_MS) } : undefined), {
      isRateLimited: isRateLimitedError,
      retryAfterMsFromError: (err) => (err instanceof FanficFetchError ? err.retryAfterMs : undefined),
      maxAttempts: light ? LIGHT_META_FETCH_ATTEMPTS : undefined,
      maxWaitMs: light ? LIGHT_META_MAX_WAIT_MS : undefined,
      onWait: (waitMs, failedAttempt, rateLimited) => {
        const secs = Math.max(1, Math.ceil(waitMs / 1000));
        onProgress?.(
          rateLimited
            ? `Rate limited; waiting ${secs}s before retry ${failedAttempt}…`
            : `Fetch failed; waiting ${secs}s before retry ${failedAttempt}…`,
          3,
        );
      },
    });
  }

  private async wattpadLightMeta(url: string): Promise<LightMetaSnapshot> {
    const lightFetch = {
      isRateLimited: isRateLimitedError,
      retryAfterMsFromError: (err: unknown) => (err instanceof FanficFetchError ? err.retryAfterMs : undefined),
      maxAttempts: LIGHT_META_FETCH_ATTEMPTS,
      maxWaitMs: LIGHT_META_MAX_WAIT_MS,
    };
    const { pathname } = new URL(url);
    const parsed = parseWattpadPath(pathname);
    let storyId = parsed.kind === 'story' ? parsed.id : null;
    if (!storyId && parsed.kind === 'part' && parsed.id) {
      const part = await fetchWithUpdatePoliteness(
        () =>
          fetchJson<{ groupId?: number | string; group?: { id?: number | string } }>(
            `https://www.wattpad.com/api/v3/story_parts/${parsed.id}?fields=${encodeURIComponent('id,groupId,group(id)')}`,
            { signal: AbortSignal.timeout(LIGHT_META_FETCH_TIMEOUT_MS) },
          ),
        lightFetch,
      );
      storyId = storyIdFromPartApi(part);
    }
    if (!storyId) throw new BadRequestException('Could not resolve Wattpad story id from URL.');
    const fields = ['id', 'title', 'completed', 'createDate', 'modifyDate', 'numParts', 'length', 'parts(id,createDate,modifyDate,wordCount)'].join(
      ',',
    );
    const story = await fetchWithUpdatePoliteness(
      () =>
        fetchJson<{
          id: number;
          title?: string;
          completed?: boolean;
          modifyDate?: string;
          createDate?: string;
          length?: number;
          numParts?: number;
          parts?: Array<{ wordCount?: number; createDate?: string; modifyDate?: string }>;
        }>(`https://www.wattpad.com/api/v3/stories/${storyId}?fields=${encodeURIComponent(fields)}`, {
          signal: AbortSignal.timeout(LIGHT_META_FETCH_TIMEOUT_MS),
        }),
      lightFetch,
    );
    return lightMetaFromWattpadStory(story);
  }
}
