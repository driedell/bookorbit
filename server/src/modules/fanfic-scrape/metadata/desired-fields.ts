import type { CustomMetadataFieldType } from '@bookorbit/types';

export const LINK_FIELD_LABEL = 'Link';

export interface DesiredFanficField {
  label: string;
  type: CustomMetadataFieldType;
}

/**
 * Custom fields for fanfic uploads (mirrors extension DESIRED_FANFIC_FIELDS).
 * Warnings / Rating / Relationships / Characters / Categories use list chips.
 */
export const DESIRED_FANFIC_FIELDS: DesiredFanficField[] = [
  { label: LINK_FIELD_LABEL, type: 'url' },
  { label: 'Warnings', type: 'list' },
  { label: 'Rating', type: 'list' },
  { label: 'Relationships', type: 'list' },
  { label: 'Characters', type: 'list' },
  { label: 'Categories', type: 'list' },
  { label: 'Complete', type: 'boolean' },
  { label: 'Word Count', type: 'number' },
];

export const SUPPORTED_FANFIC_SITE_NAMES = ['Archive of Our Own (AO3)', 'FanFiction.net', 'Wattpad'] as const;

export const SUPPORTED_FANFIC_SITES_HELP = 'Import from Link supports Archive of Our Own (AO3), FanFiction.net, and Wattpad only.';
