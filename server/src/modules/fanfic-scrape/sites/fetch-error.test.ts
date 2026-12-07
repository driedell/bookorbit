import { describe, expect, it } from 'vitest';

import { FanficFetchError, isCloudflareChallengeHtml } from './fetch-error';
import { mapScrapeError } from './map-scrape-error';

describe('isCloudflareChallengeHtml', () => {
  it('detects Just a moment title', () => {
    expect(isCloudflareChallengeHtml('<html><head><title>Just a moment...</title></head></html>')).toBe(true);
  });

  it('detects challenge-platform markup', () => {
    expect(isCloudflareChallengeHtml('<div class="cf-browser-verification"></div>')).toBe(true);
  });

  it('ignores normal story HTML', () => {
    expect(isCloudflareChallengeHtml('<div id="profile_top"><b>Title</b></div>')).toBe(false);
  });
});

describe('mapScrapeError Cloudflare', () => {
  it('maps cloudflareChallenge 403 to FANFIC_SOURCE_CLOUDFLARE, not public-works-only', () => {
    try {
      mapScrapeError(
        new FanficFetchError('Failed to fetch (403): https://www.fanfiction.net/s/1/1/', {
          status: 403,
          url: 'https://www.fanfiction.net/s/1/1/',
          cloudflareChallenge: true,
        }),
      );
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({
        response: {
          errorCode: 'FANFIC_SOURCE_CLOUDFLARE',
        },
      });
      expect(String((err as { response?: { message?: string } }).response?.message)).toMatch(/Cloudflare/i);
      expect(String((err as { response?: { message?: string } }).response?.message)).not.toMatch(/Public works only/i);
    }
  });
});
