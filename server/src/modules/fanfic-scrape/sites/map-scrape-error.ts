import { BadGatewayException, BadRequestException, HttpException, HttpStatus } from '@nestjs/common';

import { FfnFetchError } from '../ffn/fetch-polite';
import { isFanficFetchError } from './fetch-error';

function httpStatusFromError(error: unknown): number | undefined {
  if (isFanficFetchError(error)) return error.status;
  if (error instanceof FfnFetchError) return error.status;
  return undefined;
}

/** Turn raw scrape/fetch failures into Nest HttpExceptions with a user-facing message. */
export function mapScrapeError(error: unknown): never {
  if (error instanceof HttpException) throw error;

  const status = httpStatusFromError(error);
  if (typeof status === 'number') {
    if (status === 429) {
      throw new HttpException(
        {
          message: 'The fanfic site rate-limited this request (HTTP 429). Wait a minute and try again.',
          errorCode: 'FANFIC_SOURCE_RATE_LIMITED',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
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
        message: 'The fanfic site rate-limited this request (HTTP 429). Wait a minute and try again.',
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
