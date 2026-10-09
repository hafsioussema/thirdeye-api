import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AllowRestricted, AnyRole, CurrentUser, Roles } from '../auth/decorators.js';
import type { Principal } from '../auth/decorators.js';
import { Role } from '../generated/prisma/enums.js';
import { ERROR_403_CODES, USER_SCHEMA } from '../swagger-schemas.js';
import { CreateUserDto, ListUsersQuery, UpdateProfileDto } from './dto/user.dto.js';
import { UsersService } from './users.service.js';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  // Self-service routes: @AllowRestricted so applicants / must-change-password users can still use them.
  @ApiOperation({ summary: 'Own profile', description: 'Any role. Allowed while restricted, so the app can see why (`hiredAt`, `mustChangePassword`).' })
  @ApiOkResponse({ schema: USER_SCHEMA })
  @AnyRole() @AllowRestricted() @Get('me')
  me(@CurrentUser() user: Principal) {
    return this.users.me(user);
  }

  @ApiOperation({
    summary: 'Edit own profile',
    description: 'PROJECT_MANAGER / SALES_PROMOTER, also while still an applicant. Only name, phone, bio and skills are accepted; any other field is a 400.',
  })
  @ApiOkResponse({ schema: USER_SCHEMA })
  @Roles(Role.PROJECT_MANAGER, Role.SALES_PROMOTER) @AllowRestricted() @Patch('me/profile')
  updateProfile(@CurrentUser() user: Principal, @Body() dto: UpdateProfileDto) {
    return this.users.updateProfile(user, dto);
  }

  // Results are scoped by role inside UsersService (HR only ever sees applicants/staff).
  @ApiOperation({
    summary: 'List users (max 100)',
    description:
      'ADMIN sees everyone; HR_MANAGER sees only PROJECT_MANAGER / SALES_PROMOTER (a `role` filter can never widen that). ' +
      '`hired=false` lists applicants. ' + ERROR_403_CODES,
  })
  @ApiOkResponse({ schema: { type: 'array', items: USER_SCHEMA } })
  @Roles(Role.ADMIN, Role.HR_MANAGER) @Get()
  list(@CurrentUser() user: Principal, @Query() query: ListUsersQuery) {
    return this.users.list(user, query);
  }

  @ApiOperation({
    summary: 'Create an ADMIN / HYPERMARKET / HR_MANAGER account',
    description: 'ADMIN only. The password is temporary: the user must change it before doing anything else (`mustChangePassword`). 409 if the email exists.',
  })
  @ApiCreatedResponse({ schema: USER_SCHEMA })
  @Roles(Role.ADMIN) @Post()
  create(@Body() dto: CreateUserDto, @CurrentUser() user: Principal) {
    return this.users.adminCreate(dto, user);
  }

  @ApiOperation({
    summary: 'Hire an applicant',
    description: 'HR_MANAGER only. Target must be an active PROJECT_MANAGER / SALES_PROMOTER (404 otherwise). 409 if already hired. Takes effect on their next request.',
  })
  @ApiOkResponse({ schema: USER_SCHEMA })
  @Roles(Role.HR_MANAGER) @Patch(':id/hire')
  hire(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: Principal) {
    return this.users.hire(id, user);
  }

  @ApiOperation({
    summary: 'Deactivate a user',
    description: 'ADMIN: anyone except themselves. HR_MANAGER: PROJECT_MANAGER / SALES_PROMOTER only (404 otherwise). Deletes all their sessions, so access ends immediately.',
  })
  @ApiOkResponse({ schema: USER_SCHEMA })
  @Roles(Role.ADMIN, Role.HR_MANAGER) @Patch(':id/deactivate')
  deactivate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: Principal) {
    return this.users.deactivate(id, user);
  }
}
