import { describe, expect, it } from 'vitest';

import type { FicHubEpubApiResponse } from './fichub.types';
import { snapshotFromFicHubMeta } from './snapshot-from-fichub';

describe('snapshotFromFicHubMeta', () => {
  it('builds an FFN WorkSnapshot from FicHub export meta', () => {
    const api: FicHubEpubApiResponse = {
      err: 0,
      epub_url: '/cache/epub/x/demo.epub',
      meta: {
        title: 'Grow Young with Me',
        author: 'Taliesin19',
        chapters: 31,
        words: 285204,
        status: 'Complete',
        description: 'A summary.',
        source: 'https://www.fanfiction.net/s/11111990/1/',
        created: '2015-01-01T00:00:00Z',
        updated: '2016-01-01T00:00:00Z',
        rawExtendedMeta: {
          id: '11111990',
          language: 'English',
          genres: 'Romance/Humor',
          characters: 'Harry P., Hermione G.',
          rated: 'T',
          raw_fandom: 'Harry Potter',
        },
      },
    };

    const snap = snapshotFromFicHubMeta(api, 'https://www.fanfiction.net/s/11111990/1/Grow-Young-with-Me');
    expect(snap.source).toBe('ffn');
    expect(snap.externalId).toBe('11111990');
    expect(snap.title).toBe('Grow Young with Me');
    expect(snap.authors).toEqual(['Taliesin19']);
    expect(snap.chapters).toHaveLength(31);
    expect(snap.wordCount).toBe(285204);
    expect(snap.complete).toBe(true);
    expect(snap.fandoms).toEqual(['Harry Potter']);
    expect(snap.categories).toEqual(['Romance', 'Humor']);
    expect(snap.sourceUrl).toBe('https://www.fanfiction.net/s/11111990/1/');
    expect(snap.scrapeWarnings?.some((w) => /FicHub/.test(w))).toBe(true);
  });
});
