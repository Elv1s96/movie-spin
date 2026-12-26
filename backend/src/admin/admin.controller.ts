import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/jwt.strategy';
import { AdminGuard } from './admin.guard';
import { AdminService } from './admin.service';
import {
  CreateUserDto,
  UpdateModuleDto,
  UpdateUserDto,
} from './dto/admin.dto';

// Адмінка: юзери та опції модулів. Хто кого може змінювати — в AdminService.
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  listUsers() {
    return this.admin.listUsers();
  }

  @Post('users')
  createUser(@Body() dto: CreateUserDto) {
    return this.admin.createUser(dto);
  }

  @Patch('users/:id')
  updateUser(
    @CurrentUser() actor: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.admin.updateUser(actor, id, dto);
  }

  @Delete('users/:id')
  removeUser(@CurrentUser() actor: AuthUser, @Param('id') id: string) {
    return this.admin.removeUser(actor, id);
  }

  @Get('modules')
  modules() {
    return this.admin.modules();
  }

  @Patch('modules/:key')
  updateModule(@Param('key') key: string, @Body() dto: UpdateModuleDto) {
    return this.admin.setModuleForAll(key, dto.forAll);
  }
}
