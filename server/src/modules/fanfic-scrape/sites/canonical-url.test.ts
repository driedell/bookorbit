import { describe, expect, it } from 'vitest';

import { canonicalizeFanficUrl, canonicalWorkUrl } from './canonical-url';

describe('canonicalizeFanficUrl', () => {
  it('collapses AO3 chapter URLs to the work URL', () => {
    expect(canonicalizeFanficUrl('https://archiveofourown.org/works/95183751/chapters/254984796')).toBe('https://archiveofourown.org/works/95183751');
  });

  it('keeps AO3 work URLs stable', () => {
    expect(canonicalizeFanficUrl('https://archiveofourown.org/works/95183751')).toBe('https://archiveofourown.org/works/95183751');
  });

  it('normalizes FFN to chapter 1', () => {
    expect(canonicalizeFanficUrl('https://www.fanfiction.net/s/12345/3/Some-Title')).toBe('https://www.fanfiction.net/s/12345/1/');
  });

  it('leaves Wattpad part pages for the adapter to resolve', () => {
    expect(canonicalizeFanficUrl('https://www.wattpad.com/12345-some-part')).toBe('https://www.wattpad.com/12345-some-part');
  });

  it('canonicalWorkUrl strips view_full_work for AO3 Link storage', () => {
    expect(canonicalWorkUrl('ao3', 'https://archiveofourown.org/works/1?view_full_work=true')).toBe('https://archiveofourown.org/works/1');
  });
});
