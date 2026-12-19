import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

/** What the app knows about where this install came from: Play referrer params and/or AppsFlyer conversion data. */
export class ReportAttributionDto {
  @ApiPropertyOptional({ example: 'rewardtym', description: '`cz_src` from the Play install referrer (s2s sources).' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source_slug?: string;

  @ApiPropertyOptional({ example: 'abc123', description: '`cz_click` from the Play referrer, or AppsFlyer af_sub1.' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  click_id?: string;

  @ApiPropertyOptional({ example: '1700000000000-1234567890', description: 'AppsFlyer device id.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  appsflyer_id?: string;

  @ApiPropertyOptional({ example: 'adnetworkx_int', description: 'AppsFlyer media_source. `organic` or absent means organic.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  media_source?: string;

  @ApiPropertyOptional({ example: 'Coinzu Dec Launch' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  campaign?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  adset?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  ad?: string;

  @ApiPropertyOptional({ example: '2026-12-19T10:00:00.000Z', description: 'Install time as the SDK or referrer API reports it.' })
  @IsOptional()
  @IsDateString()
  install_time?: string;

  @ApiPropertyOptional({ description: 'Full conversion-data / referrer payload, kept for debugging.' })
  @IsOptional()
  @IsObject()
  raw?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: { c1: 'pub_42', c2: 'banner_a' },
    description: 'Partner pass-through values c1..c5 (cz_c1..cz_c5 in the Play referrer). Each is cut to 100 characters.',
  })
  @IsOptional()
  @IsObject()
  params?: Record<string, string>;
}
