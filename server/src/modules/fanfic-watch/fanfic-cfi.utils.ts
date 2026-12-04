/**
 * Parse a 0-based spine/chapter index from an EPUB CFI.
 * Standard text CFIs look like `epubcfi(/6/14!/4/2/1:0)` where `/6` is the spine
 * and the next even step maps to chapter index `(step/2) - 1`.
 */
export function parseSpineIndexFromCfi(cfi: string | null | undefined): number | null {
  if (!cfi) return null;
  const match = /epubcfi\(\s*\/6\/(\d+)/i.exec(cfi);
  if (!match) return null;
  const step = Number(match[1]);
  if (!Number.isFinite(step) || step < 2 || step % 2 !== 0) return null;
  return step / 2 - 1;
}

/**
 * Parse a 0-based spine index from extension EPUB hrefs like
 * `OEBPS/chapters/chapter-0010.xhtml` (1-based chapter number in the filename).
 * Fanfic builder spine is chapter-only, so filename N maps to spine index N - 1.
 */
export function parseSpineIndexFromChapterHref(href: string | null | undefined): number | null {
  if (!href) return null;
  const match = /chapter-(\d+)\.xhtml/i.exec(href);
  if (!match) return null;
  const chapterNumber = Number(match[1]);
  if (!Number.isFinite(chapterNumber) || chapterNumber < 1) return null;
  return chapterNumber - 1;
}

/** Prefer CFI spine step; fall back to chapter-NNNN href (kobo source / path). */
export function resolveResumeSpineIndex(input: { cfi?: string | null; chapterHref?: string | null }): number | null {
  return parseSpineIndexFromCfi(input.cfi) ?? parseSpineIndexFromChapterHref(input.chapterHref);
}

/**
 * Build a chapter-start CFI for a 0-based spine index.
 * Foliate restores via goTo(cfi) before percentage, so this keeps the same chapter
 * after an append even when chapter lengths are unequal.
 *
 * Include a document path after `!`. Bare `epubcfi(/6/N!)` is treated as incomplete by
 * Foliate and lands one spine item too far; `/4/2/1:0` is the usual body/text start.
 */
export function buildChapterStartCfi(spineIndex: number): string | null {
  if (!Number.isInteger(spineIndex) || spineIndex < 0) return null;
  const step = (spineIndex + 1) * 2;
  return `epubcfi(/6/${step}!/4/2/1:0)`;
}

/**
 * Rescale reading percentage after chapters were appended.
 * Prefers chapter-relative resume; falls back to chapter-count ratio when no spine index.
 * Percentage alone is only a fallback for Foliate: prefer a remapped chapter-start CFI.
 */
export function rescaleProgressPercentage(input: {
  oldPercentage: number | null | undefined;
  spineIndex: number | null;
  oldChapterCount: number | null | undefined;
  newChapterCount: number | null | undefined;
}): number | null {
  const { spineIndex, oldChapterCount, newChapterCount, oldPercentage } = input;
  const newCount = newChapterCount != null && newChapterCount > 0 ? newChapterCount : null;
  if (newCount == null) return oldPercentage ?? null;

  if (spineIndex != null && spineIndex >= 0) {
    const clamped = Math.min(spineIndex, newCount - 1);
    let fraction = 0;
    if (oldChapterCount != null && oldChapterCount > 0 && oldPercentage != null) {
      const chapterSpan = 100 / oldChapterCount;
      const chapterStart = spineIndex * chapterSpan;
      fraction = Math.min(1, Math.max(0, (oldPercentage - chapterStart) / chapterSpan));
    }
    return clampPercent(((clamped + fraction) / newCount) * 100);
  }

  if (oldPercentage == null) return null;
  if (oldChapterCount != null && oldChapterCount > 0 && newCount > oldChapterCount) {
    return clampPercent(oldPercentage * (oldChapterCount / newCount));
  }
  return clampPercent(oldPercentage);
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}
