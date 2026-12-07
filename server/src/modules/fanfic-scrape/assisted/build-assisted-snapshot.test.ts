import { describe, expect, it } from 'vitest';

import { buildAssistedWorkSnapshot } from './build-assisted-snapshot';

describe('buildAssistedWorkSnapshot', () => {
  it('builds a FFN WorkSnapshot from assisted chapters', () => {
    const snap = buildAssistedWorkSnapshot({
      url: 'https://www.fanfiction.net/s/11111990/13/Grow-Young-with-Me',
      work: {
        source: 'ffn',
        externalId: '11111990',
        sourceUrl: 'https://www.fanfiction.net/s/11111990/1/',
        title: 'Grow Young with Me',
        authors: ['Author'],
        chapters: [
          { index: 2, title: 'Two', html: '<p>b</p>' },
          { index: 1, title: 'One', html: '<p>a</p>' },
        ],
      },
    });
    expect(snap.source).toBe('ffn');
    expect(snap.externalId).toBe('11111990');
    expect(snap.sourceUrl).toContain('/s/11111990/1');
    expect(snap.chapters.map((c) => c.index)).toEqual([1, 2]);
    expect(snap.chapters[0]?.html).toContain('<p>a</p>');
  });

  it('rejects non-FFN URLs', () => {
    expect(() =>
      buildAssistedWorkSnapshot({
        url: 'https://archiveofourown.org/works/1',
        work: {
          source: 'ffn',
          externalId: '1',
          sourceUrl: 'https://www.fanfiction.net/s/1/1/',
          title: 'x',
          authors: ['a'],
          chapters: [{ index: 1, title: '1', html: '<p>x</p>' }],
        },
      }),
    ).toThrow(/FanFiction\.net/i);
  });

  it('rejects mismatched story ids', () => {
    expect(() =>
      buildAssistedWorkSnapshot({
        url: 'https://www.fanfiction.net/s/11111990/1/',
        work: {
          source: 'ffn',
          externalId: '999',
          sourceUrl: 'https://www.fanfiction.net/s/999/1/',
          title: 'x',
          authors: ['a'],
          chapters: [{ index: 1, title: '1', html: '<p>x</p>' }],
        },
      }),
    ).toThrow(/externalId/);
  });
});
