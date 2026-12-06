import { describe, expect, it } from 'vitest';

import { withAo3FetchParams } from './fetch-url';

describe('withAo3FetchParams', () => {
  it('adds view_adult for Nest fetches without AO3 cookies', () => {
    expect(withAo3FetchParams('https://archiveofourown.org/works/95183751')).toBe('https://archiveofourown.org/works/95183751?view_adult=true');
  });

  it('adds view_full_work when requested', () => {
    const url = withAo3FetchParams('https://archiveofourown.org/works/95183751/chapters/1', { viewFullWork: true });
    expect(url).toContain('view_adult=true');
    expect(url).toContain('view_full_work=true');
  });
});
