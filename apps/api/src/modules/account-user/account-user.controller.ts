import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UsePipes,
} from '@nestjs/common';
import { RequirePermissions } from 'src/guards/permissions.decorator';
import { AtLeastOnePropertyPipe } from 'src/pipes/at-least-one-property.pipe';
import { AppRequest } from 'src/types/app-request.type';
import { PaginationProvider } from '../utility/pagination.provider';
import {
  AccountUserService,
  ExpiringFollowupsQuery,
  MarkFollowupBody,
} from './account-user.service';
import { CreateAccountUserDto } from './dto/create-account-user.dto';
import { GetAllAccountUserQueryUrlDto } from './dto/get-all-account-user.dto';
import { UpdateAccountUserDto } from './dto/update-account-user.dto';

@Controller('account-user')
export class AccountUserController {
  constructor(
    private readonly accountUserService: AccountUserService,
    private readonly paginationProvider: PaginationProvider,
  ) {}

  @Get()
  @RequirePermissions('account.view')
  findAll(
    @Query() query: GetAllAccountUserQueryUrlDto,
    @Request() request: AppRequest,
  ) {
    const { pagination, filter }
      = this.paginationProvider.separateUrlParameter(query);
    return this.accountUserService.findAll(
      request.tenant_id!,
      pagination,
      filter,
    );
  }

  @Get('expiring-followups')
  @RequirePermissions('account.view')
  getExpiringFollowups(
    @Query() query: ExpiringFollowupsQuery,
    @Request() request: AppRequest,
  ) {
    return this.accountUserService.getExpiringFollowups(
      request.tenant_id!,
      query,
    );
  }

  @Get(':id/order-detail')
  @RequirePermissions('account.view')
  getOrderDetail(
    @Param('id') id: string,
    @Request() request: AppRequest,
  ) {
    return this.accountUserService.getOrderDetail(request.tenant_id!, id);
  }

  @Patch(':id/followup')
  @RequirePermissions('account.edit')
  markFollowedUp(
    @Param('id') id: string,
    @Body() body: MarkFollowupBody,
    @Request() request: AppRequest,
  ) {
    return this.accountUserService.markFollowedUp(
      request.tenant_id!,
      id,
      body || {},
    );
  }

  @Get(':id')
  @RequirePermissions('account.view')
  findById(@Param('id') id: string, @Request() request: AppRequest) {
    return this.accountUserService.findOne(request.tenant_id!, id);
  }

  @Post()
  @RequirePermissions('account.edit')
  create(
    @Body() createAccountUserDto: CreateAccountUserDto,
    @Request() request: AppRequest,
  ) {
    return this.accountUserService.create(
      request.tenant_id!,
      createAccountUserDto,
    );
  }

  @Patch(':id')
  @UsePipes(AtLeastOnePropertyPipe)
  @RequirePermissions('account.edit')
  update(
    @Param('id') accountUserId: string,
    @Body() updateAccountUserDto: UpdateAccountUserDto,
    @Request() request: AppRequest,
  ) {
    return this.accountUserService.update(
      request.tenant_id!,
      accountUserId,
      updateAccountUserDto,
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('account.delete')
  remove(@Param('id') accountUserId: string, @Request() request: AppRequest) {
    return this.accountUserService.remove(request.tenant_id!, accountUserId);
  }

  // TODO: move to other account
}
