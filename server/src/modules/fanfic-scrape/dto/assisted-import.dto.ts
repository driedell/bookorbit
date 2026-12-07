import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

/** Fastify body cap for browser-assisted FFN chapter HTML payloads. */
export const ASSISTED_IMPORT_BODY_LIMIT_BYTES = 20 * 1024 * 1024;

export const ASSISTED_MAX_CHAPTERS = 500;
export const ASSISTED_MAX_CHAPTER_HTML_CHARS = 2_000_000;

export class AssistedFanficChapterDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  index!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title!: string;

  /** Chapter body HTML from an already Cloudflare-cleared browser tab. */
  @IsString()
  @MinLength(1)
  @MaxLength(ASSISTED_MAX_CHAPTER_HTML_CHARS)
  html!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  url?: string;
}

/**
 * Browser-assisted work payload (FFN only for now).
 * Nest builds the EPUB; the extension must not.
 */
export class AssistedFanficWorkDto {
  @IsIn(['ffn'])
  source!: 'ffn';

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  externalId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  sourceUrl!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  authors!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  summary?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  language?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  tags?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  fandoms?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  warnings?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  characters?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  categories?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  rating?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  publishedAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  updatedAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  wordCount?: number;

  @IsOptional()
  @IsBoolean()
  complete?: boolean;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(ASSISTED_MAX_CHAPTERS)
  @ValidateNested({ each: true })
  @Type(() => AssistedFanficChapterDto)
  chapters!: AssistedFanficChapterDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  scrapeWarnings?: string[];
}

export class AssistedFanficImportDto {
  @IsString()
  @MinLength(1)
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  url!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  folderId?: number;

  @IsOptional()
  @IsBoolean()
  enableWatch?: boolean;

  @IsOptional()
  @IsBoolean()
  autoPull?: boolean;

  @ValidateNested()
  @Type(() => AssistedFanficWorkDto)
  work!: AssistedFanficWorkDto;
}
