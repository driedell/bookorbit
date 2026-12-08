import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, Min, ValidateIf } from 'class-validator';

export class ProgressFanficDetectDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  libraryId!: number;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  currentBookId?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5000)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  pendingBookIds?: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  checked?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  updatesFound?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  failed?: number;
}
