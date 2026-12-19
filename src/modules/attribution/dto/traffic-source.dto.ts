import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { ATTRIBUTION_EVENTS, type SourceEventMap } from '../../../database/entities/traffic-source.entity';

export class CreateTrafficSourceDto {
  @ApiProperty({ example: 'RewardTym' })
  @IsString()
  @MaxLength(120)
  name: string;

  @ApiProperty({ example: 'rewardtym', description: 'URL-safe, unique. Travels in the install referrer as cz_src.' })
  @IsString()
  @Matches(/^[a-z0-9-]{2,60}$/, { message: 'slug must be lowercase letters, numbers and hyphens only' })
  slug: string;

  @ApiPropertyOptional({ enum: ['s2s', 'mmp'], default: 's2s' })
  @IsOptional()
  @IsIn(['s2s', 'mmp'])
  type?: 's2s' | 'mmp';

  @ApiPropertyOptional({ example: 'adnetworkx_int', description: 'AppsFlyer media_source this row owns. mmp only.' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  media_source?: string;

  @ApiPropertyOptional({
    example: 'https://api.rewardtym.online/webhooks/postback/coinzu/TOKEN?click_id={click_id}&goal={event}&payout={payout}&status=approved',
    description: 'Macros: {click_id} {event} {payout} {user_id} {event_id} {status}. Required for s2s.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  postback_url_template?: string;

  @ApiPropertyOptional({ enum: ['get', 'post'], default: 'get' })
  @IsOptional()
  @IsIn(['get', 'post'])
  postback_method?: 'get' | 'post';

  @ApiPropertyOptional({
    description: `Per-event send toggle and payout. Keys: ${ATTRIBUTION_EVENTS.join(', ')}.`,
    example: { kyc_verified: { enabled: true, payout_usd: 0.8 }, first_offer: { enabled: true, payout_usd: 0.5 } },
  })
  @IsOptional()
  @IsObject()
  events?: SourceEventMap;

  @ApiPropertyOptional({ example: 50, description: 'USD/day ceiling on sent payouts. Omit for no cap.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  daily_cap_usd?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({ example: 'Contact: ops@partner.com' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

export class UpdateTrafficSourceDto {
  @ApiPropertyOptional({ example: 'RewardTym' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ enum: ['s2s', 'mmp'] })
  @IsOptional()
  @IsIn(['s2s', 'mmp'])
  type?: 's2s' | 'mmp';

  @ApiPropertyOptional({ example: 'adnetworkx_int' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  media_source?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  postback_url_template?: string | null;

  @ApiPropertyOptional({ enum: ['get', 'post'] })
  @IsOptional()
  @IsIn(['get', 'post'])
  postback_method?: 'get' | 'post';

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  events?: SourceEventMap;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  daily_cap_usd?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}
