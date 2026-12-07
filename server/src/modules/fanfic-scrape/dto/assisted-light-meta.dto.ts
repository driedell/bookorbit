import { IsString, IsUrl, MaxLength, MinLength } from 'class-validator';

/** Fastify body cap for browser-assisted AO3 navigate/work HTML (light-meta only). */
export const ASSISTED_LIGHT_META_BODY_LIMIT_BYTES = 2 * 1024 * 1024;

export class AssistedLightMetaDto {
  @IsString()
  @MinLength(1)
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  url!: string;

  /** AO3 work or `/navigate` HTML fetched with the user's browser cookies. */
  @IsString()
  @MinLength(1)
  @MaxLength(1_500_000)
  html!: string;
}
