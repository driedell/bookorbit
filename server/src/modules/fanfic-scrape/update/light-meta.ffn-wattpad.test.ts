import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { lightMetaFromFfnDocument, lightMetaFromWattpadStory } from './light-meta';

describe('lightMetaFromFfnDocument', () => {
  it('parses chapter count and words from profile_top', () => {
    const html = `
      <html><body>
        <div id="profile_top">
          <b class="xcontrast_txt">Flirt</b>
          <span class="xgray xcontrast_txt">Rated: M - English - Romance - Chapters: 12 - Words: 45,678 - Updated: Dec 1 - Published: Jan 1 - Status: Complete - id: 123</span>
        </div>
      </body></html>`;
    const doc = new JSDOM(html, { url: 'https://www.fanfiction.net/s/123/1/' }).window.document;
    const meta = lightMetaFromFfnDocument(doc, 'https://www.fanfiction.net/s/123/1/');
    expect(meta.source).toBe('ffn');
    expect(meta.externalId).toBe('123');
    expect(meta.chapterCount).toBe(12);
    expect(meta.wordCount).toBe(45678);
    expect(meta.complete).toBe(true);
  });
});

describe('lightMetaFromWattpadStory', () => {
  it('uses numParts and length from API story payload', () => {
    const meta = lightMetaFromWattpadStory({
      id: 416789252,
      title: 'Example',
      completed: false,
      modifyDate: '2026-01-02T00:00:00Z',
      length: 1000,
      numParts: 7,
      parts: [{ wordCount: 100 }, { wordCount: 200 }],
    });
    expect(meta.source).toBe('wattpad');
    expect(meta.externalId).toBe('416789252');
    expect(meta.chapterCount).toBe(2);
    expect(meta.wordCount).toBe(1000);
    expect(meta.complete).toBe(false);
  });
});
