import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';
import { ATTRIBUTION_EVENTS } from '../../../database/entities/traffic-source.entity';

const STATUSES = ['pending', 'sent', 'failed', 'skipped'] as const;

export class AcquisitionOverviewQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01', description: 'First day included (UTC). Defaults to 29 days before date_end.' })
  @IsOptional()
  @IsDateString({ strict: true })
  date_from?: string;

  @ApiPropertyOptional({ example: '2026-12-19', description: 'Last day included (UTC). Defaults to today.' })
  @IsOptional()
  @IsDateString({ strict: true })
  date_end?: string;

  @ApiPropertyOptional({ description: 'Only this source. Use `organic` for users with no source.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source_id?: string;
}

export class ListAttributionEventsDto extends ListQueryDto {
  @ApiPropertyOptional({ description: 'Only this source. Use `organic` for users with no source.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source_id?: string;

  @ApiPropertyOptional({ enum: ATTRIBUTION_EVENTS })
  @IsOptional()
  @IsIn(ATTRIBUTION_EVENTS)
  event?: (typeof ATTRIBUTION_EVENTS)[number];

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];

  @ApiPropertyOptional({ description: 'Only this user.' })
  @IsOptional()
  @IsUUID()
  cz_user_id?: string;

  @ApiPropertyOptional({ example: '2026-12-01', description: 'Created on/after this UTC date.' })
  @IsOptional()
  @IsDateString()
  date_from?: string;

  @ApiPropertyOptional({ example: '2026-12-19', description: 'Created on/before this UTC date.' })
  @IsOptional()
  @IsDateString()
  date_end?: string;
}
