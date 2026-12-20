import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
} from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { AppRequest } from 'src/types/app-request.type';
import { CrmSyncService } from './crm-sync.service';
import { CrmService } from './crm.service';
import {
  CreateCrmCampaignDto,
  CreateCrmTouchpointDto,
  CrmCustomerListQuery,
  CrmQueueQuery,
  UpdateCrmCampaignDto,
  UpdateCrmCustomerDto,
  UpdateCrmPlaybookTemplateDto,
  UpdateCrmTouchpointStatusDto,
} from './dto/crm.dto';

@Controller('crm')
export class CrmController {
  constructor(
    private readonly crmService: CrmService,
    private readonly crmSyncService: CrmSyncService,
  ) {}

  @Get('overview')
  @RequirePermissions('crm.view')
  getOverview(@Request() request: AppRequest) {
    return this.crmService.getOverview(request.tenant_id!);
  }

  @Post('sync')
  @RequirePermissions('crm.manage')
  syncDirectory(@Request() request: AppRequest) {
    return this.crmSyncService.syncCustomerDirectory(request.tenant_id!);
  }

  @Get('promo-options')
  @RequirePermissions('crm.view')
  getPromoOptions(@Request() request: AppRequest) {
    return this.crmService.getPromoOptions(request.tenant_id!);
  }

  @Get('customers/export')
  @RequirePermissions('crm.export')
  exportCustomers(
    @Query() query: CrmCustomerListQuery,
    @Request() request: AppRequest,
  ) {
    return this.crmService.exportCustomers(request.tenant_id!, query);
  }

  @Get('customers')
  @RequirePermissions('crm.view')
  listCustomers(
    @Query() query: CrmCustomerListQuery,
    @Request() request: AppRequest,
  ) {
    return this.crmService.listCustomers(request.tenant_id!, query);
  }

  @Get('customers/:identifier')
  @RequirePermissions('crm.view')
  getCustomerDetail(
    @Param('identifier') identifier: string,
    @Request() request: AppRequest,
  ) {
    return this.crmService.getCustomerDetail(request.tenant_id!, identifier);
  }

  @Patch('customers/:id')
  @RequirePermissions('crm.followup')
  updateCustomer(
    @Param('id') id: string,
    @Body() body: UpdateCrmCustomerDto,
    @Request() request: AppRequest,
  ) {
    // Pengaturan opt-out permanen butuh permission crm.manage untuk DASHBOARD_USER
    if (
      body.do_not_contact !== undefined
      && request.user?.role === 'DASHBOARD_USER'
      && !(request.user.permissions || []).includes('crm.manage')
    ) {
      throw new ForbiddenException('Membutuhkan izin crm.manage untuk mengubah status Opt-Out (do_not_contact)');
    }

    return this.crmService.updateCustomer(request.tenant_id!, id, body || {});
  }

  @Get('playbook-templates')
  @RequirePermissions('crm.view')
  getPlaybookTemplates(@Request() request: AppRequest) {
    return this.crmService.getPlaybookTemplates(request.tenant_id!);
  }

  @Patch('playbook-templates/:playbook')
  @RequirePermissions('crm.followup')
  updatePlaybookTemplate(
    @Param('playbook') playbook: string,
    @Body() body: UpdateCrmPlaybookTemplateDto,
    @Request() request: AppRequest,
  ) {
    return this.crmService.updatePlaybookTemplate(request.tenant_id!, playbook, body?.template);
  }

  @Get('queues/:playbook')
  @RequirePermissions('crm.view')
  getPlaybookQueue(
    @Param('playbook') playbook: string,
    @Query() query: CrmQueueQuery,
    @Request() request: AppRequest,
  ) {
    return this.crmService.getPlaybookQueue(request.tenant_id!, playbook, query);
  }

  @Post('touchpoints')
  @RequirePermissions('crm.followup')
  createTouchpoint(
    @Body() body: CreateCrmTouchpointDto,
    @Request() request: AppRequest,
  ) {
    const actorName = (request.user as any)?.name || (request.user as any)?.username || undefined;
    return this.crmService.createTouchpoint(request.tenant_id!, body, actorName);
  }

  @Patch('touchpoints/:id/status')
  @RequirePermissions('crm.followup')
  updateTouchpointStatus(
    @Param('id') id: string,
    @Body() body: UpdateCrmTouchpointStatusDto,
    @Request() request: AppRequest,
  ) {
    return this.crmService.updateTouchpointStatus(request.tenant_id!, id, body);
  }

  @Get('campaigns')
  @RequirePermissions('crm.view')
  listCampaigns(@Request() request: AppRequest) {
    return this.crmService.listCampaigns(request.tenant_id!);
  }

  @Post('campaigns')
  @RequirePermissions('crm.campaign')
  createCampaign(
    @Body() body: CreateCrmCampaignDto,
    @Request() request: AppRequest,
  ) {
    const createdBy = (request.user as any)?.name || (request.user as any)?.username || undefined;
    return this.crmService.createCampaign(request.tenant_id!, body, createdBy);
  }

  @Patch('campaigns/:id')
  @RequirePermissions('crm.campaign')
  updateCampaign(
    @Param('id') id: string,
    @Body() body: UpdateCrmCampaignDto,
    @Request() request: AppRequest,
  ) {
    return this.crmService.updateCampaign(request.tenant_id!, id, body);
  }
}
