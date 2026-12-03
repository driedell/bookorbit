import { FANFIC_PULL_PROGRESS_MODES, FANFIC_PULL_PROGRESS_STAGES } from '@bookorbit/types';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';

export class PullProgressDto {
  @IsString()
  @IsIn([...FANFIC_PULL_PROGRESS_STAGES])
  stage!: (typeof FANFIC_PULL_PROGRESS_STAGES)[number];

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(500)
  detail?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  percent?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  current?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  total?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @IsIn([...FANFIC_PULL_PROGRESS_MODES])
  mode?: (typeof FANFIC_PULL_PROGRESS_MODES)[number] | null;
}
