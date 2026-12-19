import { Body, Controller, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/auth/request-user.types';
import { resolveDevicePlatform } from '../../common/utils/device-platform.util';
import { AttributionService } from './attribution.service';
import { ReportAttributionDto } from './dto/report-attribution.dto';

@ApiTags('attribution')
@ApiBearerAuth()
@Controller('users/me/attribution')
export class AttributionController {
  constructor(private readonly attributionService: AttributionService) {}

  @Post()
  @ApiOperation({
    summary: 'Report where this install came from (Play referrer or AppsFlyer conversion data). Idempotent.',
  })
  report(@CurrentUser() user: RequestUser, @Body() dto: ReportAttributionDto, @Req() req: Request) {
    return this.attributionService.report(user.cz_user_id, dto, resolveDevicePlatform(undefined, req));
  }
}
