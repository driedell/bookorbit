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

  it('ignores AO3 pages that only embed Cloudflare bot JS on a real work', () => {
    const ao3Like =
      '<html><head><title>A Cadmean Victory - DarknessEnthroned - Harry Potter [Archive of Our Own]</title></head>' +
      '<body><div id="workskin"><h2>Chapter 1</h2></div>' +
      `<script>var u='/cdn-cgi/challenge-platform/scripts/jsd/main.js?ray=abc';</script></body></html>`;
    expect(isCloudflareChallengeHtml(ao3Like)).toBe(false);
  });

  it('still detects FFN-style interstitial challenge markers', () => {
    const interstitial =
      '<html><head><title>Just a moment...</title></head><body>' +
      '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script>' +
      '<input type="hidden" name="cf-turnstile-response" />' +
      '</body></html>';
    expect(isCloudflareChallengeHtml(interstitial)).toBe(true);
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
      const message = String((err as { response?: { message?: string } }).response?.message);
      expect(message).toMatch(/FanFiction\.net/i);
      expect(message).toMatch(/Cloudflare/i);
      expect(message).not.toMatch(/Public works only/i);
      expect(message).not.toMatch(/import an AO3/i);
    }
  });

  it('uses AO3-specific Cloudflare copy for archiveofourown.org URLs', () => {
    try {
      mapScrapeError(
        new FanficFetchError('Failed to fetch (403): https://archiveofourown.org/works/29805303', {
          status: 403,
          url: 'https://archiveofourown.org/works/29805303',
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
      const message = String((err as { response?: { message?: string } }).response?.message);
      expect(message).toMatch(/Archive of Our Own/i);
      expect(message).not.toMatch(/FanFiction\.net/i);
      expect(message).not.toMatch(/import an AO3/i);
      expect(message).not.toMatch(/Wattpad link/i);
    }
  });

  it('uses AO3-specific rate-limit copy for 429', () => {
    try {
      mapScrapeError(
        new FanficFetchError('Failed to fetch (429): https://archiveofourown.org/works/29805303', {
          status: 429,
          url: 'https://archiveofourown.org/works/29805303',
        }),
      );
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({
        response: {
          errorCode: 'FANFIC_SOURCE_RATE_LIMITED',
        },
      });
      const message = String((err as { response?: { message?: string } }).response?.message);
      expect(message).toMatch(/Archive of Our Own/i);
      expect(message).not.toMatch(/FanFiction\.net/i);
    }
  });
});
