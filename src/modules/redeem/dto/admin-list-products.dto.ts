import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ListQueryDto } from '../../../common/dto/list-query.dto';

export class AdminListProductsDto extends ListQueryDto {
  @ApiPropertyOptional({ description: 'Filter by brand (partial match).' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  brand?: string;

  @ApiPropertyOptional({ description: 'Filter by category name.' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @ApiPropertyOptional({
    description: 'Filter by vendor, e.g. phaze or reloadly.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  provider?: string;

  @ApiPropertyOptional({
    enum: ['active', 'inactive'],
    description: 'Only active or only hidden.',
  })
  @IsOptional()
  @IsIn(['active', 'inactive'])
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  status?: 'active' | 'inactive';
}

/** App withdrawals: every gift card order, newest first. */
export class AdminListOrdersDto extends ListQueryDto {
  @ApiPropertyOptional({ description: "User email or name, brand, or the vendor's order id (partial match)." })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({ enum: ['pending', 'fulfilled', 'failed'] })
  @IsOptional()
  @IsIn(['pending', 'fulfilled', 'failed'])
  status?: 'pending' | 'fulfilled' | 'failed';

  @ApiPropertyOptional({ example: '2026-12-01', description: 'First UTC day included.' })
  @IsOptional()
  @IsDateString({ strict: true })
  date_from?: string;

  @ApiPropertyOptional({ example: '2026-12-17', description: 'Last UTC day included.' })
  @IsOptional()
  @IsDateString({ strict: true })
  date_end?: string;
}
