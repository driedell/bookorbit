import { BadRequestException, Injectable, Logger } from '@nestjs/common';

import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { scrapeWorkWithChaptersFromDocument } from './ao3/scrape';
import { scrapeFfnWorkFromUrl } from './ffn/server-scrape';
import { SUPPORTED_FANFIC_SITES_HELP } from './metadata/desired-fields';
import { withCanonicalSourceUrl } from './sites/canonical-url';
import { detectWorkPage } from './sites/detect';
import { fetchDocument } from './sites/dom';
import type { ScrapeProgressFn } from './sites/scrape-progress';
import type { WorkSnapshot, WorkSource } from './sites/types';
import { lightMetaFromAo3Document, lightMetaFromFfnDocument, lightMetaFromWattpadStory, sourceFromLinkUrl } from './update/light-meta';
import type { LightMetaSnapshot } from './update/types';
import { scrapeWattpadWorkFromUrl } from './wattpad/server-scrape';
import { fetchJson } from './sites/dom';
import { parseWattpadPath, storyIdFromPartApi } from './wattpad/resolve';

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

  async fetchLightMeta(url: string): Promise<LightMetaSnapshot> {
    const source = this.requireSupportedSource(url);
    const event = 'fanfic_scrape.light_meta';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] source=${source} url="${sanitizeLogValue(url)}" - light meta started`);
    try {
      let meta: LightMetaSnapshot;
      if (source === 'wattpad') {
        meta = await this.wattpadLightMeta(url);
      } else if (source === 'ao3') {
        const doc = await fetchDocument(url);
        meta = lightMetaFromAo3Document(doc, url);
      } else {
        const doc = await fetchDocument(url);
        meta = lightMetaFromFfnDocument(doc, url);
      }
      this.logger.log(
        `[${event}] [end] source=${source} chapterCount=${meta.chapterCount} durationMs=${Date.now() - startedAt} - light meta completed`,
      );
      return meta;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] source=${source} durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - light meta failed`,
      );
      throw error;
    }
  }

  async scrapeFullWork(url: string, onProgress?: ScrapeProgressFn): Promise<WorkSnapshot> {
    const source = this.requireSupportedSource(url);
    const event = 'fanfic_scrape.full';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] source=${source} url="${sanitizeLogValue(url)}" - full scrape started`);
    try {
      let snapshot: WorkSnapshot;
      if (source === 'ao3') {
        onProgress?.('Fetching work page…', 2);
        const doc = await fetchDocument(url);
        snapshot = await scrapeWorkWithChaptersFromDocument(doc, url, onProgress, null);
      } else if (source === 'ffn') {
        snapshot = await scrapeFfnWorkFromUrl(url, onProgress);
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
      throw error;
    }
  }

  private async wattpadLightMeta(url: string): Promise<LightMetaSnapshot> {
    const { pathname } = new URL(url);
    const parsed = parseWattpadPath(pathname);
    let storyId = parsed.kind === 'story' ? parsed.id : null;
    if (!storyId && parsed.kind === 'part' && parsed.id) {
      const part = await fetchJson<{ groupId?: number | string; group?: { id?: number | string } }>(
        `https://www.wattpad.com/api/v3/story_parts/${parsed.id}?fields=${encodeURIComponent('id,groupId,group(id)')}`,
      );
      storyId = storyIdFromPartApi(part);
    }
    if (!storyId) throw new BadRequestException('Could not resolve Wattpad story id from URL.');
    const fields = ['id', 'title', 'completed', 'createDate', 'modifyDate', 'numParts', 'length', 'parts(id,createDate,modifyDate,wordCount)'].join(
      ',',
    );
    const story = await fetchJson<{
      id: number;
      title?: string;
      completed?: boolean;
      modifyDate?: string;
      createDate?: string;
      length?: number;
      numParts?: number;
      parts?: Array<{ wordCount?: number; createDate?: string; modifyDate?: string }>;
    }>(`https://www.wattpad.com/api/v3/stories/${storyId}?fields=${encodeURIComponent(fields)}`);
    return lightMetaFromWattpadStory(story);
  }
}
