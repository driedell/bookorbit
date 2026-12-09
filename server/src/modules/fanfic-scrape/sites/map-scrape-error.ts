import { BadGatewayException, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

import { FfnFetchError } from '../ffn/fetch-polite';
import { isFanficFetchError } from './fetch-error';

type FanficErrorSource = 'ao3' | 'ffn' | 'wattpad' | 'unknown';

function httpStatusFromError(error: unknown): number | undefined {
  if (isFanficFetchError(error)) return error.status;
  if (error instanceof FfnFetchError) return error.status;
  return undefined;
}

function isCloudflareChallengeError(error: unknown): boolean {
  return isFanficFetchError(error) && error.cloudflareChallenge === true;
}

function sourceFromError(error: unknown): FanficErrorSource {
  const url =
    (isFanficFetchError(error) ? error.url : undefined) || (error instanceof Error ? error.message : typeof error === 'string' ? error : '');
  if (/archiveofourown\.org/i.test(url)) return 'ao3';
  if (/fanfiction\.net/i.test(url)) return 'ffn';
  if (/wattpad\.com/i.test(url)) return 'wattpad';
  return 'unknown';
}

function rateLimitedMessage(source: FanficErrorSource): string {
  switch (source) {
    case 'ao3':
      return 'Archive of Our Own rate-limited this server (HTTP 429). Wait a minute and try again, or use browser assist from the extension if available.';
    case 'ffn':
      return 'FanFiction.net rate-limited this request (HTTP 429). Wait a minute and try again.';
    case 'wattpad':
      return 'Wattpad rate-limited this request (HTTP 429). Wait a minute and try again.';
    default:
      return 'The fanfic site rate-limited this request (HTTP 429). Wait a minute and try again.';
  }
}

function cloudflareMessage(source: FanficErrorSource): string {
  switch (source) {
    case 'ao3':
      return 'Archive of Our Own is blocking this server with a Cloudflare check or similar bot challenge. This is not a restricted/login-only work. Wait and try again, or use browser assist from the extension if available.';
    case 'ffn':
      return 'FanFiction.net is blocking this server with a Cloudflare browser check. This is not a restricted/login-only work. Try again later from a host Cloudflare allows, use FicHub when available, or browser-assist from the extension.';
    case 'wattpad':
      return 'Wattpad is blocking this server with a Cloudflare browser check. This is not a restricted/login-only work. Wait and try again later.';
    default:
      return 'The fanfic site is blocking this server with a Cloudflare browser check. This is not a restricted/login-only work. Wait and try again later.';
  }
}

/** Turn raw scrape/fetch failures into Nest HttpExceptions with a user-facing message. */
export function mapScrapeError(error: unknown): never {
  if (error instanceof HttpException) throw error;

  const source = sourceFromError(error);
  const status = httpStatusFromError(error);
  if (typeof status === 'number') {
    if (status === 429) {
      const retryAfterMs = isFanficFetchError(error) ? error.retryAfterMs : undefined;
      throw new HttpException(
        {
          message: rateLimitedMessage(source),
          errorCode: 'FANFIC_SOURCE_RATE_LIMITED',
          ...(typeof retryAfterMs === 'number' ? { retryAfterMs } : {}),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (isCloudflareChallengeError(error) || (status === 403 && /Just a moment|cloudflare/i.test(error instanceof Error ? error.message : ''))) {
      throw new BadGatewayException({
        message: cloudflareMessage(source),
        errorCode: 'FANFIC_SOURCE_CLOUDFLARE',
      });
    }
    if (status === 403 || status === 401) {
      throw new BadRequestException({
        message: `The fanfic site refused access (HTTP ${status}). Public works only for now.`,
        errorCode: 'FANFIC_SOURCE_FORBIDDEN',
      });
    }
    if (status === 404) {
      throw new BadRequestException({
        message: 'That work was not found on the fanfic site (HTTP 404). Check the URL.',
        errorCode: 'FANFIC_SOURCE_NOT_FOUND',
      });
    }
    if (status >= 500) {
      throw new BadGatewayException({
        message: `The fanfic site returned HTTP ${status}. Try again shortly.`,
        errorCode: 'FANFIC_SOURCE_UNAVAILABLE',
      });
    }
    throw new BadRequestException({
      message: `Could not fetch that work (HTTP ${status}).`,
      errorCode: 'FANFIC_SOURCE_FETCH_FAILED',
    });
  }

  const msg = error instanceof Error ? error.message : String(error);
  if (/\(429\)/.test(msg) || /rate.?limit/i.test(msg)) {
    throw new HttpException(
      {
        message: rateLimitedMessage(sourceFromError(error)),
        errorCode: 'FANFIC_SOURCE_RATE_LIMITED',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  throw new BadGatewayException({
    message: msg.slice(0, 400) || 'Fanfic scrape failed.',
    errorCode: 'FANFIC_SCRAPE_FAILED',
  });
}
