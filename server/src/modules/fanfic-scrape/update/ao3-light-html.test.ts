import { describe, expect, it } from 'vitest';
import { ao3NavigateUrl } from '../ao3/fetch-url';
import { lightMetaFromAo3Html } from './ao3-light-html';

const NAVIGATE_HTML = `
<html><head><title>Flirt - Chapter Index - Archive of Our Own</title></head>
<body>
  <h2 class="heading"><a href="/works/94638931">Flirt</a></h2>
  <ol class="chapter index group">
    <li><a href="/works/94638931/chapters/1">1. One</a></li>
    <li><a href="/works/94638931/chapters/2">2. Two</a></li>
    <li><a href="/works/94638931/chapters/3">3. Three</a></li>
  </ol>
</body></html>
`;

const WORK_STATS_HTML = `
<html><body>
  <h2 class="heading"><a href="/works/94638931">Flirt</a></h2>
  <dl class="stats">
    <dt class="words">Words:</dt><dd class="words">12,345</dd>
    <dt class="chapters">Chapters:</dt><dd class="chapters">29/?</dd>
    <dt class="status">Updated:</dt><dd class="status">2026-01-15</dd>
  </dl>
</body></html>
`;

describe('lightMetaFromAo3Html', () => {
  it('counts chapters from the navigate index', () => {
    const meta = lightMetaFromAo3Html(NAVIGATE_HTML, 'https://archiveofourown.org/works/94638931');
    expect(meta.chapterCount).toBe(3);
    expect(meta.title).toBe('Flirt');
    expect(meta.externalId).toBe('94638931');
    expect(meta.sourceUrl).toContain('/works/94638931');
  });

  it('strips Chapter Index for … by … navigate titles', () => {
    const html = `<html><head><title>Chapter Index for Flirt by DodgerTalon - Archive of Our Own</title></head>
      <body><ol class="chapter index group"><li><a>1</a></li><li><a>2</a></li></ol></body></html>`;
    const meta = lightMetaFromAo3Html(html, 'https://archiveofourown.org/works/94638931');
    expect(meta.title).toBe('Flirt');
    expect(meta.chapterCount).toBe(2);
  });

  it('reads stats from a work preface page without chapter bodies', () => {
    const meta = lightMetaFromAo3Html(WORK_STATS_HTML, 'https://archiveofourown.org/works/94638931');
    expect(meta.chapterCount).toBe(29);
    expect(meta.wordCount).toBe(12345);
    expect(meta.updatedAt).toBe('2026-01-15');
    expect(meta.complete).toBe(false);
  });
});

describe('ao3NavigateUrl', () => {
  it('builds the adult navigate URL for a work', () => {
    expect(ao3NavigateUrl('https://archiveofourown.org/works/94638931/chapters/99')).toBe(
      'https://archiveofourown.org/works/94638931/navigate?view_adult=true',
    );
  });
});
