import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { ao3NavigateUrl, withAo3FetchParams } from './ao3/fetch-url';
import { scrapeWorkWithChaptersFromDocument } from './ao3/scrape';
import { FicHubClient } from './fichub/fichub.client';
import { lightMetaFromFicHub } from './fichub/light-meta-from-fichub';
import { scrapeFfnMetadataFromUrl, scrapeFfnWorkFromUrl } from './ffn/server-scrape';
import { SUPPORTED_FANFIC_SITES_HELP } from './metadata/desired-fields';
import { canonicalizeFanficUrl, withCanonicalSourceUrl } from './sites/canonical-url';
import { detectWorkPage } from './sites/detect';
import { fetchDocument, fetchHtml, fetchJson } from './sites/dom';
import { FanficFetchError, isFanficFetchError, isRateLimitedError } from './sites/fetch-error';
import { mapScrapeError } from './sites/map-scrape-error';
import type { ScrapeProgressFn } from './sites/scrape-progress';
import type { WorkSnapshot, WorkSource } from './sites/types';
import { lightMetaFromAo3Html } from './update/ao3-light-html';
import { lightMetaFromFfnDocument, lightMetaFromWattpadStory, sourceFromLinkUrl } from './update/light-meta';
import { LIGHT_META_FETCH_ATTEMPTS, LIGHT_META_FETCH_TIMEOUT_MS, LIGHT_META_MAX_WAIT_MS, fetchWithUpdatePoliteness } from './update/politeness';
import type { LightMetaSnapshot } from './update/types';
import { parseWattpadPath, storyIdFromPartApi } from './wattpad/resolve';
import { scrapeWattpadWorkFromUrl } from './wattpad/server-scrape';

@Injectable()
export class FanficSiteAdapterService {
  private readonly logger = new Logger(FanficSiteAdapterService.name);

  constructor(private readonly fichub: FicHubClient) {}

  requireSupportedSource(url: string): WorkSource {
    const source = sourceFromLinkUrl(url) ?? detectWorkPage(url)?.source ?? null;
    // Royal Road EPUB/light-meta is extension-owned; Nest Import/Pull adapters stay unused for it.
    if (!source || source === 'royalroad') {
      throw new BadRequestException(`${SUPPORTED_FANFIC_SITES_HELP} Unsupported URL: ${url.trim() || '(empty)'}`);
    }
    return source;
  }

  /** Canonical work/chapter-1 URL used for fetch + Link field. */
  resolveFetchUrl(url: string): { source: WorkSource; fetchUrl: string } {
    const source = this.requireSupportedSource(url);
    return { source, fetchUrl: canonicalizeFanficUrl(url) };
  }

  /**
   * Touch AO3 once so DNS/TLS are warm before the first library light-meta navigate.
   * Best-effort: never throws; returns elapsed ms.
   */
  async warmAo3Connection(timeoutMs: number): Promise<number> {
    const startedAt = Date.now();
    try {
      await fetchHtml('https://archiveofourown.org/', { signal: AbortSignal.timeout(Math.max(100, timeoutMs)) });
    } catch {
      // 429 / timeout still primes the connection pool for the next navigate.
    }
    return Date.now() - startedAt;
  }

  async fetchLightMeta(url: string): Promise<LightMetaSnapshot> {
    const { source, fetchUrl } = this.resolveFetchUrl(url);
    const event = 'fanfic_scrape.light_meta';
    const startedAt = Date.now();
    const lightUrl = source === 'ao3' ? ao3NavigateUrl(fetchUrl) : fetchUrl;
    this.logger.log(`[${event}] [start] source=${source} url="${sanitizeLogValue(lightUrl)}" - light meta started`);
    try {
      let meta: LightMetaSnapshot;
      let fetchMs = 0;
      let parseMs = 0;
      if (source === 'wattpad') {
        const fetchStarted = Date.now();
        meta = await this.wattpadLightMeta(url);
        fetchMs = Date.now() - fetchStarted;
      } else if (source === 'ao3') {
        const timed = await this.ao3LightMeta(fetchUrl);
        meta = timed.meta;
        fetchMs = timed.fetchMs;
        parseMs = timed.parseMs;
      } else {
        const timed = await this.ffnLightMeta(fetchUrl);
        meta = timed.meta;
        fetchMs = timed.fetchMs;
        parseMs = timed.parseMs;
      }
      this.logger.log(
        `[${event}] [end] source=${source} chapterCount=${meta.chapterCount} fetchMs=${fetchMs} parseMs=${parseMs} durationMs=${Date.now() - startedAt} - light meta completed`,
      );
      return meta;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] source=${source} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - light meta failed`,
      );
      mapScrapeError(error);
    }
  }

  /**
   * FFN story-page metadata only (chapter list + profile fields; no body HTML).
   * Used when EPUB bodies come from FicHub.
   */
  async scrapeFfnMetadataOnly(url: string, onProgress?: ScrapeProgressFn): Promise<WorkSnapshot> {
    const { source, fetchUrl } = this.resolveFetchUrl(url);
    if (source !== 'ffn') {
      throw new BadRequestException('FFN metadata scrape requires a FanFiction.net story URL.');
    }
    const event = 'fanfic_scrape.ffn_meta';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] source=ffn url="${sanitizeLogValue(fetchUrl)}" - FFN metadata scrape started`);
    try {
      const snapshot = withCanonicalSourceUrl(await scrapeFfnMetadataFromUrl(fetchUrl, onProgress));
      this.logger.log(
        `[${event}] [end] source=ffn chapters=${snapshot.chapters.length} durationMs=${Date.now() - startedAt} - FFN metadata scrape completed`,
      );
      return snapshot;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] source=ffn durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - FFN metadata scrape failed`,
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

  private lightFetchOpts(onProgress?: ScrapeProgressFn) {
    return {
      isRateLimited: isRateLimitedError,
      retryAfterMsFromError: (err: unknown) => (err instanceof FanficFetchError ? err.retryAfterMs : undefined),
      maxAttempts: LIGHT_META_FETCH_ATTEMPTS,
      maxWaitMs: LIGHT_META_MAX_WAIT_MS,
      retryOnRateLimit: false as const,
      onWait: (waitMs: number, failedAttempt: number, rateLimited: boolean) => {
        const secs = Math.max(1, Math.ceil(waitMs / 1000));
        onProgress?.(
          rateLimited
            ? `Rate limited; waiting ${secs}s before retry ${failedAttempt}…`
            : `Fetch failed; waiting ${secs}s before retry ${failedAttempt}…`,
          3,
        );
      },
    };
  }

  /**
   * FFN light-meta for Check / Detect: try Nest story-page scrape first;
   * on Cloudflare / fetch failure use FicHub export JSON meta (no EPUB download).
   */
  private async ffnLightMeta(fetchUrl: string): Promise<{ meta: LightMetaSnapshot; fetchMs: number; parseMs: number }> {
    const fetchStarted = Date.now();
    try {
      const doc = await this.fetchDocumentPolite(fetchUrl, undefined, { light: true });
      const fetchMs = Date.now() - fetchStarted;
      const parseStarted = Date.now();
      const meta = lightMetaFromFfnDocument(doc, fetchUrl);
      return { meta, fetchMs, parseMs: Date.now() - parseStarted };
    } catch (nestError) {
      const nestMsg = nestError instanceof Error ? nestError.message : String(nestError);
      const cf = isFanficFetchError(nestError) && nestError.cloudflareChallenge === true;
      this.logger.warn(
        `[fanfic_scrape.light_meta] [start] source=ffn url="${sanitizeLogValue(fetchUrl)}" nestFail=true cloudflare=${cf} - Nest FFN light-meta failed; trying FicHub meta`,
      );
      try {
        const api = await this.fichub.fetchExportMeta(fetchUrl);
        const parseStarted = Date.now();
        const meta = lightMetaFromFicHub(api, fetchUrl);
        return { meta, fetchMs: Date.now() - fetchStarted, parseMs: Date.now() - parseStarted };
      } catch (fichubError) {
        this.logger.warn(
          `[fanfic_scrape.light_meta] [fail] source=ffn url="${sanitizeLogValue(fetchUrl)}" nestError="${sanitizeLogValue(nestMsg)}" fichubError="${sanitizeLogValue(fichubError instanceof Error ? fichubError.message : String(fichubError))}" - FFN light-meta Nest+FicHub both failed`,
        );
        // Prefer the Nest Cloudflare mapping when that was the page failure.
        throw nestError;
      }
    }
  }

  /** AO3 light-meta: small `/navigate` page + cheerio stats/index parse (no JSDOM, no full work). */
  private async ao3LightMeta(workUrl: string): Promise<{ meta: LightMetaSnapshot; fetchMs: number; parseMs: number }> {
    const navigateUrl = ao3NavigateUrl(workUrl);
    const fetchStarted = Date.now();
    const html = await fetchWithUpdatePoliteness(
      () => fetchHtml(navigateUrl, { signal: AbortSignal.timeout(LIGHT_META_FETCH_TIMEOUT_MS) }),
      this.lightFetchOpts(),
    );
    const fetchMs = Date.now() - fetchStarted;
    const parseStarted = Date.now();
    const meta = lightMetaFromAo3Html(html, workUrl);
    return { meta, fetchMs, parseMs: Date.now() - parseStarted };
  }

  private async fetchDocumentPolite(url: string, onProgress?: ScrapeProgressFn, opts?: { light?: boolean }): Promise<Document> {
    const light = opts?.light === true;
    return fetchWithUpdatePoliteness(
      () => fetchDocument(url, light ? { signal: AbortSignal.timeout(LIGHT_META_FETCH_TIMEOUT_MS) } : undefined),
      light
        ? this.lightFetchOpts(onProgress)
        : {
            isRateLimited: isRateLimitedError,
            retryAfterMsFromError: (err) => (err instanceof FanficFetchError ? err.retryAfterMs : undefined),
            onWait: this.lightFetchOpts(onProgress).onWait,
          },
    );
  }

  private async wattpadLightMeta(url: string): Promise<LightMetaSnapshot> {
    const lightFetch = this.lightFetchOpts();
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
