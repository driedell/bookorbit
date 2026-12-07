import { describe, expect, it } from 'vitest';

import type { FicHubEpubApiResponse } from './fichub.types';
import { lightMetaFromFicHub } from './light-meta-from-fichub';

describe('lightMetaFromFicHub', () => {
  it('maps FicHub export JSON meta to LightMetaSnapshot', () => {
    const api: FicHubEpubApiResponse = {
      err: 0,
      meta: {
        title: 'Harry Potter and the International Triwizard Tournament',
        chapters: 57,
        words: 400000,
        status: 'Complete',
        updated: '2020-01-15T00:00:00Z',
        source: 'https://www.fanfiction.net/s/13140418/1/',
        rawExtendedMeta: { id: '13140418' },
      },
    };
    const meta = lightMetaFromFicHub(api, 'https://www.fanfiction.net/s/13140418/1/');
    expect(meta.source).toBe('ffn');
    expect(meta.externalId).toBe('13140418');
    expect(meta.chapterCount).toBe(57);
    expect(meta.wordCount).toBe(400000);
    expect(meta.complete).toBe(true);
    expect(meta.sourceUrl).toBe('https://www.fanfiction.net/s/13140418/1/');
  });
});
