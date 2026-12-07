import { BadRequestException } from '@nestjs/common';

import type { AssistedFanficImportDto } from '../dto/assisted-import.dto';
import { canonicalizeFanficUrl } from '../sites/canonical-url';
import { sourceFromLinkUrl } from '../update/light-meta';
import type { WorkSnapshot } from '../sites/types';

/** Map browser-assisted FFN payload → WorkSnapshot Nest can EPUB. */
export function buildAssistedWorkSnapshot(dto: AssistedFanficImportDto): WorkSnapshot {
  const url = dto.url.trim();
  const source = sourceFromLinkUrl(url);
  if (source !== 'ffn') {
    throw new BadRequestException('Browser-assisted import is only supported for FanFiction.net when Nest hits Cloudflare.');
  }
  if (dto.work.source !== 'ffn') {
    throw new BadRequestException('Assisted work.source must be ffn.');
  }

  const canonical = canonicalizeFanficUrl(url);
  const storyId = canonical.match(/\/s\/(\d+)/)?.[1];
  if (!storyId) throw new BadRequestException('Not a FanFiction.net story URL (/s/…).');
  if (dto.work.externalId.trim() !== storyId) {
    throw new BadRequestException(`Assisted work.externalId (${dto.work.externalId}) does not match URL story id ${storyId}.`);
  }

  const chapters = [...dto.work.chapters]
    .map((ch) => ({
      index: ch.index,
      title: ch.title.trim() || `Chapter ${ch.index}`,
      url: (ch.url?.trim() || `https://www.fanfiction.net/s/${storyId}/${ch.index}/`).slice(0, 2000),
      html: ch.html,
    }))
    .sort((a, b) => a.index - b.index);

  if (!chapters.every((ch) => ch.html.trim())) {
    throw new BadRequestException('Every assisted chapter must include non-empty HTML.');
  }

  const indexes = chapters.map((c) => c.index);
  if (new Set(indexes).size !== indexes.length) {
    throw new BadRequestException('Assisted chapters must have unique index values.');
  }

  return {
    source: 'ffn',
    sourceUrl: canonical,
    externalId: storyId,
    title: dto.work.title.trim() || 'Untitled',
    authors: dto.work.authors.map((a) => a.trim()).filter(Boolean),
    summary: dto.work.summary?.trim() || '',
    language: dto.work.language,
    tags: dto.work.tags ?? [],
    fandoms: dto.work.fandoms ?? [],
    warnings: dto.work.warnings ?? [],
    characters: dto.work.characters,
    categories: dto.work.categories,
    rating: dto.work.rating,
    publishedAt: dto.work.publishedAt,
    updatedAt: dto.work.updatedAt,
    wordCount: dto.work.wordCount,
    complete: dto.work.complete,
    chapters,
    scrapeWarnings: [...(dto.work.scrapeWarnings ?? []), 'Imported via browser-assisted FFN (Nest was blocked by Cloudflare).'],
  };
}
