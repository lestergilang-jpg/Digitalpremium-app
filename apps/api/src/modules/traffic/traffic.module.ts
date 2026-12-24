import { forwardRef, Module } from '@nestjs/common';
import { DatabaseModule } from 'src/database/database.module';
import { StorefrontModule } from '../storefront/storefront.module';
import { UtilityModule } from '../utility/utility.module';
import {
  TrafficPublicController,
  TrafficStatisticController,
} from './traffic.controller';
import { TrafficService } from './traffic.service';

@Module({
  imports: [DatabaseModule, UtilityModule, forwardRef(() => StorefrontModule)],
  controllers: [TrafficPublicController, TrafficStatisticController],
  providers: [TrafficService],
  exports: [TrafficService],
})
export class TrafficModule {}
