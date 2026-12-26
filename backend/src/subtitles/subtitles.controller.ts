import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthUser } from '../auth/jwt.strategy';
import { GeminiService } from '../gemini/gemini.service';
import { SubtitlesService } from './subtitles.service';
import { SubtitleJobsService } from './subtitle-jobs.service';
import {
  CreateJobDto,
  GeneratePromptDto,
  PresetDto,
  UpdatePresetDto,
} from './dto/subtitles.dto';

// Переклад субтитрів: пресети промптів і фонові завдання перекладу. Файл
// розбирає й збирає назад браузер; перекладає бекенд у черзі, без участі сторінки.
@UseGuards(JwtAuthGuard)
@Controller('subtitles')
export class SubtitlesController {
  constructor(
    private readonly subtitles: SubtitlesService,
    private readonly gemini: GeminiService,
    private readonly jobs: SubtitleJobsService,
  ) {}

  /** Чи готовий розділ до роботи — щоб сторінка одразу показала причину, якщо ні. */
  @Get('config')
  config(@CurrentUser() user: AuthUser) {
    return {
      configured: !!this.gemini.apiKey,
      allowed: this.subtitles.isAllowed(user.email),
      models: this.gemini.models,
    };
  }

  @Get('presets')
  listPresets(@CurrentUser() user: AuthUser) {
    return this.subtitles.listPresets(user.id);
  }

  @Post('presets')
  createPreset(@CurrentUser() user: AuthUser, @Body() dto: PresetDto) {
    return this.subtitles.createPreset(user.id, dto);
  }

  @Patch('presets/:id')
  updatePreset(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePresetDto,
  ) {
    return this.subtitles.updatePreset(id, user.id, dto);
  }

  @Delete('presets/:id')
  removePreset(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.subtitles.removePreset(id, user.id);
  }

  /**
   * Чернетка промпту під конкретний твір. У БД нічого не пише: користувач
   * перечитує текст у полі й сам зберігає його пресетом.
   */
  @Post('presets/generate')
  @HttpCode(200)
  generate(@CurrentUser() user: AuthUser, @Body() dto: GeneratePromptDto) {
    this.subtitles.assertAllowed(user.email);
    return this.gemini.generatePrompt(dto.title.trim(), dto.language.trim());
  }

  // ---------- Фонові завдання перекладу ----------

  @Get('jobs')
  listJobs(@CurrentUser() user: AuthUser) {
    return this.jobs.list(user.id);
  }

  @Post('jobs')
  createJob(@CurrentUser() user: AuthUser, @Body() dto: CreateJobDto) {
    this.subtitles.assertAllowed(user.email);
    return this.jobs.create(user.id, dto);
  }

  @Get('jobs/:id')
  job(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.jobs.detail(id, user.id);
  }

  @Post('jobs/:id/cancel')
  @HttpCode(200)
  cancelJob(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.jobs.cancel(id, user.id);
  }

  @Post('jobs/:id/resume')
  @HttpCode(200)
  resumeJob(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    this.subtitles.assertAllowed(user.email);
    return this.jobs.resume(id, user.id);
  }

  @Delete('jobs/:id')
  removeJob(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.jobs.remove(id, user.id);
  }
}
