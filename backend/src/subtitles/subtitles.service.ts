import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PresetDto, UpdatePresetDto } from './dto/subtitles.dto';

@Injectable()
export class SubtitlesService {
  constructor(private readonly prisma: PrismaService) {}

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
