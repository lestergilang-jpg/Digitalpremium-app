import { Module } from '@nestjs/common';
import { UtilityModule } from '../utility/utility.module';
import { CrmSyncService } from './crm-sync.service';
import { CrmController } from './crm.controller';
import { CrmService } from './crm.service';

@Module({
  imports: [UtilityModule],
  controllers: [CrmController],
  providers: [CrmSyncService, CrmService],
  exports: [CrmSyncService, CrmService],
})
export class CrmModule {}
