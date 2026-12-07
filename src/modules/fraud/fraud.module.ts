import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../../database/entities/user.entity';
import { UserDevice } from '../../database/entities/user-device.entity';
import { FraudService } from './fraud.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, UserDevice])],
  providers: [FraudService],
  exports: [FraudService],
})
export class FraudModule {}
