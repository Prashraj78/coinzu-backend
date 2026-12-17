import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import type { UserSignupPlatform } from '../../../database/entities/user.entity';
import { SIGNUP_METHODS, type SignupMethod } from '../../../common/utils/device-platform.util';

export class AdminEconomyQueryDto {
  @ApiPropertyOptional({
    example: '2026-11-11',
    description: 'First day included (UTC). Defaults to today.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  date_from?: string;

  @ApiPropertyOptional({
    example: '2026-11-11',
    description: 'Last day included (UTC). Defaults to today.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  date_end?: string;

  @ApiPropertyOptional({
    enum: ['app', 'web'],
    description: 'Only users who signed up there. Omit for everyone.',
  })
  @IsOptional()
  @IsIn(['app', 'web'])
  signup_platform?: UserSignupPlatform;

  @ApiPropertyOptional({
    enum: SIGNUP_METHODS,
    description: 'Only users who signed up by email, Google or Telegram. Omit for everyone.',
  })
  @IsOptional()
  @IsIn(SIGNUP_METHODS)
  signup_method?: SignupMethod;
}

export class AdminAppErrorsQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-10',
    description:
      'First day included (UTC). Defaults to 6 days before date_end.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  date_from?: string;

  @ApiPropertyOptional({
    example: '2026-12-17',
    description: 'Last day included (UTC). Defaults to today.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  date_end?: string;

  @ApiPropertyOptional({
    example: 'CZDUSER011',
    description: 'Only this error code.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  cz_error_code?: string;
}
