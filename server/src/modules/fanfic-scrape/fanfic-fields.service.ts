import { Injectable, Logger } from '@nestjs/common';
import { Permission } from '@bookorbit/types';

import type { RequestUser } from '../../common/types/request-user';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';
import { CustomMetadataService } from '../custom-metadata/custom-metadata.service';
import { DESIRED_FANFIC_FIELDS } from './metadata/desired-fields';
import type { CustomMetadataFieldSummary } from './metadata/map-types';

export interface EnsureFanficFieldsResult {
  fields: CustomMetadataFieldSummary[];
  created: string[];
  enabled: string[];
  warnings: string[];
}

@Injectable()
export class FanficFieldsService {
  private readonly logger = new Logger(FanficFieldsService.name);

  constructor(private readonly customMetadata: CustomMetadataService) {}

  /**
   * Ensure fanfic custom fields exist and are enabled on `libraryId` (idempotent).
   * Same field set as the Chrome extension `ensureFanficCustomFields`.
   */
  async ensureForLibrary(libraryId: number, user: RequestUser): Promise<EnsureFanficFieldsResult> {
    const event = 'fanfic_fields.ensure';
    const startedAt = Date.now();
    this.logger.log(`[${event}] [start] libraryId=${libraryId} userId=${user.id} - ensure fanfic fields started`);

    const canManage = user.isSuperuser === true || user.permissions?.includes(Permission.ManageLibraries);

    let fields = await this.customMetadata.listFieldSummaries();
    const created: string[] = [];
    const enabled: string[] = [];
    const warnings: string[] = [];

    for (const desired of DESIRED_FANFIC_FIELDS) {
      let match = fields.find((f) => !f.archivedAt && f.label.toLowerCase() === desired.label.toLowerCase() && f.type === desired.type);

      if (!match) {
        if (!canManage) {
          warnings.push(`Missing custom field “${desired.label}” (${desired.type}). Grant Manage libraries so BookOrbit can auto-create it.`);
          continue;
        }
        try {
          const createdField = await this.customMetadata.createField({
            label: desired.label,
            type: desired.type,
            enabledLibraryIds: [libraryId],
          });
          created.push(desired.label);
          fields = await this.customMetadata.listFieldSummaries();
          match = fields.find((f) => !f.archivedAt && f.label.toLowerCase() === desired.label.toLowerCase() && f.type === desired.type) ?? {
            id: createdField.id,
            label: createdField.label,
            type: createdField.type,
            displayOrder: createdField.displayOrder,
            archivedAt: createdField.archivedAt,
            enabledLibraryIds: createdField.enabledLibraryIds,
          };
        } catch (err) {
          warnings.push(`Could not create “${desired.label}”: ${err instanceof Error ? err.message : String(err)}`);
          continue;
        }
      }

      if (!match.enabledLibraryIds.includes(libraryId)) {
        if (!canManage) {
          warnings.push(`Field “${desired.label}” exists but is not enabled on this library. Enable it in Settings, or grant Manage libraries.`);
          continue;
        }
        try {
          const nextIds = [...new Set([...match.enabledLibraryIds, libraryId])];
          await this.customMetadata.updateField(match.id, { enabledLibraryIds: nextIds });
          enabled.push(desired.label);
          fields = await this.customMetadata.listFieldSummaries();
        } catch (err) {
          warnings.push(`Could not enable “${desired.label}” on library ${libraryId}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    this.logger.log(
      `[${event}] [end] libraryId=${libraryId} userId=${user.id} created=${created.length} enabled=${enabled.length} warnings=${warnings.length} durationMs=${Date.now() - startedAt} - ensure fanfic fields completed`,
    );
    if (warnings.length) {
      this.logger.warn(
        `[${event}] [end] libraryId=${libraryId} warning="${sanitizeLogValue(warnings.join('; '))}" - ensure fanfic fields had warnings`,
      );
    }

    return { fields, created, enabled, warnings };
  }
}
