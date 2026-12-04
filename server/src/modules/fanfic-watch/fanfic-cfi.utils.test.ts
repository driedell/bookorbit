import { describe, expect, it } from 'vitest';

import {
  buildChapterStartCfi,
  parseSpineIndexFromCfi,
  parseSpineIndexFromChapterHref,
  rescaleProgressPercentage,
  resolveResumeSpineIndex,
} from './fanfic-cfi.utils';

describe('parseSpineIndexFromCfi', () => {
  it('parses a standard text CFI spine step', () => {
    expect(parseSpineIndexFromCfi('epubcfi(/6/14!/4/2/1:0)')).toBe(6);
  });

  it('returns null for missing or invalid CFI', () => {
    expect(parseSpineIndexFromCfi(null)).toBeNull();
    expect(parseSpineIndexFromCfi('not-a-cfi')).toBeNull();
    expect(parseSpineIndexFromCfi('epubcfi(/6/13!/4)')).toBeNull();
  });
});

describe('parseSpineIndexFromChapterHref', () => {
  it('parses extension chapter filenames to 0-based spine index', () => {
    expect(parseSpineIndexFromChapterHref('OEBPS/chapters/chapter-0010.xhtml')).toBe(9);
    expect(parseSpineIndexFromChapterHref('chapters/chapter-0001.xhtml')).toBe(0);
  });

  it('returns null for unrelated hrefs', () => {
    expect(parseSpineIndexFromChapterHref(null)).toBeNull();
    expect(parseSpineIndexFromChapterHref('nav.xhtml')).toBeNull();
  });
});

describe('resolveResumeSpineIndex', () => {
  it('prefers CFI over chapter href', () => {
    expect(
      resolveResumeSpineIndex({
        cfi: 'epubcfi(/6/20!/4/2/1:0)',
        chapterHref: 'OEBPS/chapters/chapter-0007.xhtml',
      }),
    ).toBe(9);
  });

  it('falls back to chapter href when CFI is missing', () => {
    expect(
      resolveResumeSpineIndex({
        cfi: null,
        chapterHref: 'OEBPS/chapters/chapter-0010.xhtml',
      }),
    ).toBe(9);
  });
});

describe('buildChapterStartCfi', () => {
  it('builds a chapter-start CFI with a document path Foliate can resolve', () => {
    expect(buildChapterStartCfi(9)).toBe('epubcfi(/6/20!/4/2/1:0)');
    expect(buildChapterStartCfi(0)).toBe('epubcfi(/6/2!/4/2/1:0)');
  });

  it('rejects invalid spine indexes', () => {
    expect(buildChapterStartCfi(-1)).toBeNull();
    expect(buildChapterStartCfi(1.5)).toBeNull();
  });
});

describe('rescaleProgressPercentage', () => {
  it('resumes at the same chapter after an append', () => {
    expect(
      rescaleProgressPercentage({
        oldPercentage: 45,
        spineIndex: 4,
        oldChapterCount: 10,
        newChapterCount: 12,
      }),
    ).toBeCloseTo((4.5 / 12) * 100, 5);
  });

  it('falls back to chapter-count ratio without a spine index', () => {
    expect(
      rescaleProgressPercentage({
        oldPercentage: 90,
        spineIndex: null,
        oldChapterCount: 10,
        newChapterCount: 12,
      }),
    ).toBeCloseTo(75, 5);
  });
});
