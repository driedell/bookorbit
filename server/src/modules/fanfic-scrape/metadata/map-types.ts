import type { CustomMetadataFieldType } from '@bookorbit/types';

export type { CustomMetadataFieldType };

export interface CustomMetadataFieldSummary {
  id: number;
  label: string;
  type: CustomMetadataFieldType;
  displayOrder: number;
  archivedAt: string | null;
  enabledLibraryIds: number[];
}

/** Subset of BookOrbit update-metadata body used by fanfic import/pull. */
export interface UpdateBookMetadataDto {
  title?: string;
  authors?: string[];
  description?: string;
  language?: string;
  tags?: string[];
  genres?: string[];
  seriesName?: string | null;
  seriesIndex?: string | null;
  publishedDate?: string | null;
  publishedYear?: number | null;
  customMetadata?: Array<{ fieldId: number; value: string | number | boolean | string[] | null }>;
  enableFanficWatch?: boolean;
}
