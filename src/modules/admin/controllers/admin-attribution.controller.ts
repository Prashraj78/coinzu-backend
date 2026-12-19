import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../../common/decorators/roles.decorator';
import { AttributionService } from '../../attribution/attribution.service';
import {
  AcquisitionOverviewQueryDto,
  ListAttributionEventsDto,
} from '../../attribution/dto/attribution-query.dto';
import {
  CreateTrafficSourceDto,
  UpdateTrafficSourceDto,
} from '../../attribution/dto/traffic-source.dto';
import { AdminAttributionService } from '../services/admin-attribution.service';

@ApiTags('admin-acquisition')
@ApiBearerAuth()
@Roles('admin')
@Controller('admin/acquisition')
export class AdminAttributionController {
  constructor(
    private readonly adminAttributionService: AdminAttributionService,
    private readonly attributionService: AttributionService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'Install → KYC → first offer funnel, quality and payouts per traffic source for a date range (admin only)' })
  overview(@Query() query: AcquisitionOverviewQueryDto) {
    return this.adminAttributionService.overview(query);
  }

  @Get('sources')
  @ApiOperation({ summary: 'Every traffic source with today\'s installs, KYC passes and payout (admin only)' })
  sources() {
    return this.adminAttributionService.sources();
  }

  @Post('sources')
  @ApiOperation({ summary: 'Onboard a traffic source: type, per-event payouts, postback URL (admin only)' })
  createSource(@Body() dto: CreateTrafficSourceDto) {
    return this.attributionService.createSource(dto);
  }

  @Patch('sources/:id')
  @ApiOperation({ summary: 'Update a traffic source (admin only)' })
  updateSource(@Param('id') id: string, @Body() dto: UpdateTrafficSourceDto) {
    return this.attributionService.updateSource(id, dto);
  }

  @Get('sources/:id/links')
  @ApiOperation({ summary: 'Tracking link, Play referrer shape and postback macros to hand this source (admin only)' })
  async links(@Param('id') id: string) {
    const source = await this.attributionService.getSourceOrFail(id);
    return this.attributionService.linksFor(source);
  }

  @Get('events')
  @ApiOperation({ summary: 'Outbound postback log, newest first, filterable by source, event, status, user, date (admin only)' })
  events(@Query() query: ListAttributionEventsDto) {
    return this.adminAttributionService.listEvents(query);
  }

  @Post('events/:id/retry')
  @ApiOperation({ summary: 'Re-send one failed postback now (admin only)' })
  retry(@Param('id') id: string) {
    return this.attributionService.retry(id);
  }
}
