import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ModuleGuard } from '../access/module.guard';
import { RequireModule } from '../access/require-module.decorator';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/jwt.strategy';
import { SongsService } from './songs.service';
import { AddMarksDto, CreateSongDto } from './songs.dto';

// Тексти пісень із перекладом. Слова й фрази в тексті прив'язуються до
// карток розділу «Картки» — самі картки створює й редагує /cards.
@UseGuards(JwtAuthGuard, ModuleGuard)
@RequireModule('songs')
@Controller('songs')
export class SongsController {
  constructor(private readonly songs: SongsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.songs.list(user.id);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateSongDto) {
    return this.songs.create(user.id, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.songs.get(id, user.id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.songs.remove(id, user.id);
  }

  @Post(':id/marks')
  addMarks(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: AddMarksDto,
  ) {
    return this.songs.addMarks(id, user.id, dto);
  }

  @Delete(':id/marks/:markId')
  removeMark(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('markId') markId: string,
  ) {
    return this.songs.removeMark(id, user.id, markId);
  }
}
