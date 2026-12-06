import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, IsUrl, Min, MinLength } from 'class-validator';

export class ImportFromLinkDto {
  @IsString()
  @MinLength(1)
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  url!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  folderId?: number;

  /** Default true when omitted (empty-library intake Watch default). */
  @IsOptional()
  @IsBoolean()
  enableWatch?: boolean;

  @IsOptional()
  @IsBoolean()
  autoPull?: boolean;
}
