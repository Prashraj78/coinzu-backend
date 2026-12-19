import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TrafficSource } from '../../database/entities/traffic-source.entity';
import { UserAttribution } from '../../database/entities/user-attribution.entity';
import { AttributionEventRecord } from '../../database/entities/attribution-event.entity';
import { User } from '../../database/entities/user.entity';
import { AttributionController } from './attribution.controller';
import { AttributionService } from './attribution.service';

/** Global so auth, kyc, wallet, redeem and daily can call `track()` without importing anything. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([TrafficSource, UserAttribution, AttributionEventRecord, User])],
  controllers: [AttributionController],
  providers: [AttributionService],
  exports: [AttributionService],
})
export class AttributionModule {}
