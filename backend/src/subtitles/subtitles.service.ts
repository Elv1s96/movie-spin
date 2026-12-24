import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { PresetDto, UpdatePresetDto } from './dto/subtitles.dto';

@Injectable()
export class SubtitlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Переклад витрачає квоту ключа Gemini, а реєстрація на сайті відкрита.
   * SUBTITLES_ALLOWED_EMAILS (через кому) обмежує, кому він доступний;
   * порожнє значення — усім, хто ввійшов.
   */
  isAllowed(email: string): boolean {
    const list = (this.config.get<string>('SUBTITLES_ALLOWED_EMAILS') ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return !list.length || list.includes(email.toLowerCase());
  }

  assertAllowed(email: string) {
    if (!this.isAllowed(email)) {
      throw new ForbiddenException(
        'Переклад субтитрів недоступний для цього акаунта',
      );
    }
  }

  listPresets(userId: string) {
    return this.prisma.subtitlePreset.findMany({
      where: { userId },
      orderBy: { name: 'asc' },
    });
  }

  createPreset(userId: string, dto: PresetDto) {
    return this.prisma.subtitlePreset.create({
      data: { userId, name: dto.name.trim(), prompt: dto.prompt },
    });
  }

  private async assertOwned(id: string, userId: string) {
    const preset = await this.prisma.subtitlePreset.findUnique({
      where: { id },
    });
    if (!preset) throw new NotFoundException('Пресет не знайдено');
    if (preset.userId !== userId) throw new ForbiddenException();
    return preset;
  }

  async updatePreset(id: string, userId: string, dto: UpdatePresetDto) {
    await this.assertOwned(id, userId);
    return this.prisma.subtitlePreset.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.prompt !== undefined ? { prompt: dto.prompt } : {}),
      },
    });
  }

  async removePreset(id: string, userId: string) {
    await this.assertOwned(id, userId);
    await this.prisma.subtitlePreset.delete({ where: { id } });
    return { ok: true };
  }
}
