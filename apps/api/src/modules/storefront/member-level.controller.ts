import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { AppRequest } from 'src/types/app-request.type';
import {
  CreateMemberLevelDto,
  OverrideCustomerLevelDto,
  UpdateMemberLevelDto,
  UpdateMemberLevelRulesDto,
} from './member-level.dto';
import { MemberLevelService } from './member-level.service';

@Controller('member-levels')
export class MemberLevelAdminController {
  constructor(private readonly memberLevelService: MemberLevelService) {}

  @Get()
  @RequirePermissions('product.view')
  getOverview(@Req() req: AppRequest) {
    return this.memberLevelService.getAdminDashboardOverview(req.tenant_id!);
  }

  @Post()
  @RequirePermissions('product.create')
  createLevel(@Req() req: AppRequest, @Body() dto: CreateMemberLevelDto) {
    return this.memberLevelService.createLevel(req.tenant_id!, dto);
  }

  @Patch('settings/rules')
  @RequirePermissions('product.edit')
  updateRules(@Req() req: AppRequest, @Body() dto: UpdateMemberLevelRulesDto) {
    return this.memberLevelService.updateRules(req.tenant_id!, dto);
  }

  @Get('members')
  @RequirePermissions('product.view')
  listMembers(
    @Req() req: AppRequest,
    @Query('search') search?: string,
    @Query('level_id') level_id?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.memberLevelService.listGoogleMembersForAdmin(req.tenant_id!, {
      search,
      level_id,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Patch('members/:customerId/override')
  @RequirePermissions('product.edit')
  overrideCustomerLevel(
    @Req() req: AppRequest,
    @Param('customerId') customerId: string,
    @Body() dto: OverrideCustomerLevelDto,
  ) {
    return this.memberLevelService.overrideCustomerLevel(req.tenant_id!, customerId, dto);
  }

  @Patch(':id')
  @RequirePermissions('product.edit')
  updateLevel(
    @Req() req: AppRequest,
    @Param('id') id: string,
    @Body() dto: UpdateMemberLevelDto,
  ) {
    return this.memberLevelService.updateLevel(req.tenant_id!, id, dto);
  }

  @Delete(':id')
  @RequirePermissions('product.delete')
  deleteLevel(@Req() req: AppRequest, @Param('id') id: string) {
    return this.memberLevelService.deleteLevel(req.tenant_id!, id);
  }
}
