import { Injectable, Logger } from '@nestjs/common';

import { sanitizeLogValue } from '../../../common/utils/log-sanitize.utils';
import { parseRetryAfterMs } from '../ffn/fetch-polite';
import { sanitizeFilename } from '../epub/sanitize';
import { FicHubError, type FicHubEpubApiResponse, type FicHubEpubDownload } from './fichub.types';

const FICHUB_ORIGIN = 'https://fichub.net';
/** FicHub ToS: identify client; do not spoof a browser UA. */
const FICHUB_UA = 'BookOrbit/1.0 (+https://github.com/driedell/bookorbit; personal library tool)';
const EXPORT_TIMEOUT_MS = 120_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const MAX_EPUB_BYTES = 80 * 1024 * 1024;

@Injectable()
export class FicHubClient {
  private readonly logger = new Logger(FicHubClient.name);
  /** Serialize FicHub calls (API asks for no concurrent requests). */
  private queue: Promise<void> = Promise.resolve();

  /**
   * Request FicHub export JSON only (includes meta.chapters / words).
   * Does not download the EPUB — used for FFN light-meta / Check / Detect.
   */
  async fetchExportMeta(ficUrl: string): Promise<FicHubEpubApiResponse> {
    return this.enqueue(() => this.fetchExportMetaUnqueued(ficUrl));
  }

  /**
   * Request an EPUB export for a fic URL, then download bytes.
   * Cache hits return quickly; cold builds may take tens of seconds.
   */
  async downloadEpub(ficUrl: string): Promise<FicHubEpubDownload> {
    return this.enqueue(() => this.downloadEpubUnqueued(ficUrl));
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async fetchExportMetaUnqueued(ficUrl: string): Promise<FicHubEpubApiResponse> {
    const event = 'fanfic_scrape.fichub_meta';
    const startedAt = Date.now();
    const q = ficUrl.trim();
    this.logger.log(`[${event}] [start] url="${sanitizeLogValue(q)}" - FicHub export meta started`);
    try {
      const api = await this.requestExport(q);
      if (api.err !== 0) {
        throw new FicHubError(`FicHub export failed (err=${api.err})`, { code: 'upstream', status: 502 });
      }
      if (typeof api.meta?.chapters !== 'number' && !api.meta?.rawExtendedMeta?.chapters) {
        throw new FicHubError('FicHub response missing chapter meta', { code: 'bad_response' });
      }
      this.logger.log(
        `[${event}] [end] url="${sanitizeLogValue(q)}" chapters=${api.meta?.chapters ?? 'n/a'} words=${api.meta?.words ?? 'n/a'} durationMs=${Date.now() - startedAt} - FicHub export meta completed`,
      );
      return api;
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] url="${sanitizeLogValue(q)}" durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - FicHub export meta failed`,
      );
      throw error;
    }
  }

  private async downloadEpubUnqueued(ficUrl: string): Promise<FicHubEpubDownload> {
    const event = 'fanfic_scrape.fichub';
    const startedAt = Date.now();
    const q = ficUrl.trim();
    this.logger.log(`[${event}] [start] url="${sanitizeLogValue(q)}" - FicHub EPUB export started`);

    try {
      const api = await this.requestExport(q);
      if (api.err !== 0) {
        throw new FicHubError(`FicHub export failed (err=${api.err})`, { code: 'upstream', status: 502 });
      }
      const relative = api.epub_url || api.urls?.epub;
      if (!relative) {
        throw new FicHubError('FicHub response missing epub_url', { code: 'bad_response' });
      }
      const downloadUrl = relative.startsWith('http') ? relative : `${FICHUB_ORIGIN}${relative}`;
      const buffer = await this.downloadBytes(downloadUrl);
      const filename = this.suggestFilename(api);
      const durationMs = Date.now() - startedAt;
      this.logger.log(
        `[${event}] [end] url="${sanitizeLogValue(q)}" bytes=${buffer.byteLength} durationMs=${durationMs} - FicHub EPUB download completed`,
      );
      return { buffer, filename, downloadUrl, api, durationMs };
    } catch (error) {
      this.logger.warn(
        `[${event}] [fail] url="${sanitizeLogValue(q)}" durationMs=${Date.now() - startedAt} errorClass=${error instanceof Error ? error.constructor.name : 'Unknown'} error="${sanitizeLogValue(error instanceof Error ? error.message : String(error))}" - FicHub EPUB failed`,
      );
      throw error;
    }
  }

  private async requestExport(ficUrl: string): Promise<FicHubEpubApiResponse> {
    const url = `${FICHUB_ORIGIN}/api/v0/epub?q=${encodeURIComponent(ficUrl)}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: {
          'User-Agent': FICHUB_UA,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(EXPORT_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || /aborted|timeout/i.test(error.message))) {
        throw new FicHubError('FicHub export timed out waiting for cache/build', { code: 'timeout' });
      }
      throw new FicHubError(error instanceof Error ? error.message : String(error), { code: 'upstream' });
    }

    if (res.status === 429) {
      throw new FicHubError('FicHub rate-limited this request (HTTP 429)', {
        code: 'rate_limited',
        status: 429,
        retryAfterMs: parseRetryAfterMs(res.headers.get('retry-after')),
      });
    }
    if (res.status === 404) {
      throw new FicHubError('FicHub could not find that work (HTTP 404)', { code: 'not_found', status: 404 });
    }
    if (!res.ok) {
      throw new FicHubError(`FicHub export HTTP ${res.status}`, { code: 'upstream', status: res.status });
    }

    let api: FicHubEpubApiResponse;
    try {
      api = (await res.json()) as FicHubEpubApiResponse;
    } catch {
      throw new FicHubError('FicHub returned invalid JSON', { code: 'bad_response', status: res.status });
    }
    return api;
  }

  private async downloadBytes(downloadUrl: string): Promise<Buffer> {
    let res: Response;
    try {
      res = await fetch(downloadUrl, {
        headers: {
          'User-Agent': FICHUB_UA,
          Accept: 'application/epub+zip,application/octet-stream,*/*',
        },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || /aborted|timeout/i.test(error.message))) {
        throw new FicHubError('FicHub EPUB download timed out', { code: 'timeout' });
      }
      throw new FicHubError(error instanceof Error ? error.message : String(error), { code: 'download_failed' });
    }
    if (!res.ok) {
      throw new FicHubError(`FicHub EPUB download HTTP ${res.status}`, {
        code: 'download_failed',
        status: res.status,
      });
    }
    const ab = await res.arrayBuffer();
    if (ab.byteLength <= 0) {
      throw new FicHubError('FicHub EPUB download was empty', { code: 'download_failed' });
    }
    if (ab.byteLength > MAX_EPUB_BYTES) {
      throw new FicHubError(`FicHub EPUB exceeds size cap (${ab.byteLength} bytes)`, { code: 'download_failed' });
    }
    return Buffer.from(ab);
  }

  private suggestFilename(api: FicHubEpubApiResponse): string {
    if (api.slug?.trim()) return `${sanitizeFilename(api.slug.trim())}.epub`;
    const title = api.meta?.title?.trim() || 'fanfic';
    const author = api.meta?.author?.trim() || 'unknown';
    return `${sanitizeFilename(title)} - ${sanitizeFilename(author)}.epub`;
  }
}
