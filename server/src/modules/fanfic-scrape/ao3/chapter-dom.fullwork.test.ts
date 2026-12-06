import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

import { parseFullWorkChapters, selectChapterBlocks } from './chapter-dom';
import { scrapeWorkWithChaptersFromDocument } from './scrape';

/** Optional local capture from a live AO3 fetch (not committed). */
const fixturePath = join(__dirname, '../../../../../local/ao3-full-adult.html');

describe('AO3 full-work scrape without chapter select', () => {
  it('parses multi-chapter blocks into the snapshot chapter list', async () => {
    const html = `<!DOCTYPE html><html><body>
      <dl class="stats"><dt class="chapters">Chapters:</dt><dd class="chapters">3/?</dd></dl>
      <h2 class="title heading">Fixture Work</h2>
      <a rel="author">Author</a>
      <div class="preface group">
        <div class="summary module"><blockquote class="userstuff"><p>WORK_SUMMARY</p></blockquote></div>
      </div>
      <div id="chapters">
        <div id="chapter-1" class="chapter">
          <div class="chapter preface group"><h3 class="title">Chapter 1: One</h3></div>
          <div class="userstuff module" role="article"><p>BODY_ONE</p></div>
        </div>
        <div id="chapter-2" class="chapter">
          <div class="chapter preface group"><h3 class="title">Chapter 2: Two</h3></div>
          <div class="userstuff module" role="article"><p>BODY_TWO</p></div>
        </div>
        <div id="chapter-3" class="chapter">
          <div class="chapter preface group"><h3 class="title">Chapter 3: Three</h3></div>
          <div class="userstuff module" role="article"><p>BODY_THREE</p></div>
        </div>
      </div>
    </body></html>`;
    const pageUrl = 'https://archiveofourown.org/works/99?view_adult=true&view_full_work=true';
    const doc = new JSDOM(html, { url: pageUrl }).window.document;
    expect(selectChapterBlocks(doc)).toHaveLength(3);

    const snapshot = await scrapeWorkWithChaptersFromDocument(doc, pageUrl, undefined, null);
    expect(snapshot.chapters).toHaveLength(3);
    expect(snapshot.chapters.map((c) => c.html)).toEqual(
      expect.arrayContaining([expect.stringContaining('BODY_ONE'), expect.stringContaining('BODY_TWO'), expect.stringContaining('BODY_THREE')]),
    );
  });

  it.skipIf(!existsSync(fixturePath))('loads all 17 chapters from the captured AO3 full-work HTML', async () => {
    const html = readFileSync(fixturePath, 'utf8');
    const pageUrl = 'https://archiveofourown.org/works/95183751?view_adult=true&view_full_work=true';
    const doc = new JSDOM(html, { url: pageUrl }).window.document;
    expect(selectChapterBlocks(doc).length).toBe(17);
    expect(parseFullWorkChapters(doc).filter((c) => c.html.trim())).toHaveLength(17);

    const snapshot = await scrapeWorkWithChaptersFromDocument(doc, pageUrl, undefined, null);
    expect(snapshot.chapters).toHaveLength(17);
    expect(snapshot.chapters.every((c) => Boolean(c.html?.trim()))).toBe(true);
    expect(snapshot.sourceUrl).toBe('https://archiveofourown.org/works/95183751');
  });
});
