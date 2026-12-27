import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AddMarksDto, CreateSongDto } from './songs.dto';
import {
  MAX_LINES,
  SongLine,
  SongSection,
  overlaps,
  parseLyrics,
  songTag,
  validRange,
} from './songs-lyrics';

/** Стільки ж, скільки дозволяє форма картки. */
const MAX_CARD_TAGS = 10;

const clean = (v?: string | null): string | null => {
  const s = (v ?? '').trim().replace(/\s+/g, ' ');
  return s ? s : null;
};

@Injectable()
export class SongsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const songs = await this.prisma.song.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { marks: { select: { cardId: true } } },
    });
    return songs.map((song) => ({
      id: song.id,
      title: song.title,
      artist: song.artist,
      createdAt: song.createdAt,
      lineCount: (song.lines as unknown as SongLine[]).filter((l) => l.original)
        .length,
      // Скільки різних карток підсвічено в тексті, а не скільки місць.
      wordCount: new Set(song.marks.map((m) => m.cardId)).size,
    }));
  }

  private async assertOwned(id: string, userId: string) {
    const song = await this.prisma.song.findUnique({ where: { id } });
    if (!song) throw new NotFoundException('Пісню не знайдено');
    if (song.userId !== userId) throw new ForbiddenException();
    return song;
  }

  /** Пісня з підсвіченнями й картками, на які вони посилаються. */
  async get(id: string, userId: string) {
    await this.assertOwned(id, userId);
    const song = await this.prisma.song.findUniqueOrThrow({
      where: { id },
      include: {
        marks: { orderBy: [{ line: 'asc' }, { start: 'asc' }] },
      },
    });
    const cardIds = [...new Set(song.marks.map((m) => m.cardId))];
    const cards = await this.prisma.card.findMany({
      where: { id: { in: cardIds }, userId },
      include: { meanings: { orderBy: { position: 'asc' } } },
    });
    return {
      id: song.id,
      title: song.title,
      artist: song.artist,
      createdAt: song.createdAt,
      lines: song.lines as unknown as SongLine[],
      sections: song.sections as unknown as SongSection[] | null,
      marks: song.marks.map(({ id: markId, line, start, end, cardId }) => ({
        id: markId,
        line,
        start,
        end,
        cardId,
      })),
      cards,
    };
  }

  async create(userId: string, dto: CreateSongDto) {
    const title = clean(dto.title);
    if (!title) throw new BadRequestException('Вкажи назву пісні');
    const lyrics = parseLyrics(dto.lines);
    if (!lyrics) {
      throw new BadRequestException(
        'У файлі має бути список куплетів: [ { "section": "Chorus", "lines": [ { "original": "…", "translation": "…" } ] } ]',
      );
    }
    const { lines, sections } = lyrics;
    if (lines.length > MAX_LINES) {
      throw new BadRequestException(
        `Забагато рядків: найбільше ${MAX_LINES} на пісню`,
      );
    }
    const song = await this.prisma.song.create({
      data: {
        userId,
        title,
        artist: clean(dto.artist),
        lines: lines.map((l) => ({ ...l })),
        sections: sections ? sections.map((x) => ({ ...x })) : undefined,
      },
    });
    return this.get(song.id, userId);
  }

  async remove(id: string, userId: string) {
    await this.assertOwned(id, userId);
    await this.prisma.song.delete({ where: { id } });
    return { ok: true };
  }

  /**
   * Підсвічує слова чи фрази й прив'язує їх до карток. Картки отримують тег
   * із назвою пісні — за ним у грі можна повторювати слова саме цієї пісні.
   */
  async addMarks(id: string, userId: string, dto: AddMarksDto) {
    const song = await this.assertOwned(id, userId);
    const lines = song.lines as unknown as SongLine[];
    const existing = await this.prisma.songMark.findMany({
      where: { songId: id },
    });
    const taken = [...existing];
    for (const m of dto.marks) {
      if (!validRange(lines, m)) {
        throw new BadRequestException('Такого місця в тексті немає');
      }
      if (taken.some((t) => overlaps(t, m))) {
        throw new BadRequestException('Це місце вже підсвічене');
      }
      taken.push({ ...m, id: '', songId: id });
    }
    const cardIds = [...new Set(dto.marks.map((m) => m.cardId))];
    const cards = await this.prisma.card.findMany({
      where: { id: { in: cardIds }, userId },
    });
    if (cards.length !== cardIds.length) {
      throw new NotFoundException('Картку не знайдено');
    }
    const tag = songTag(song.title);
    const toTag = cards.filter(
      (c) => tag && !c.tags.includes(tag) && c.tags.length < MAX_CARD_TAGS,
    );
    await this.prisma.$transaction([
      this.prisma.songMark.createMany({
        data: dto.marks.map(({ line, start, end, cardId }) => ({
          songId: id,
          line,
          start,
          end,
          cardId,
        })),
      }),
      ...toTag.map((c) =>
        this.prisma.card.update({
          where: { id: c.id },
          data: { tags: [...c.tags, tag] },
        }),
      ),
    ]);
    return this.get(id, userId);
  }

  /** Знімає підсвічення; сама картка лишається в пулі. */
  async removeMark(id: string, userId: string, markId: string) {
    await this.assertOwned(id, userId);
    await this.prisma.songMark.deleteMany({
      where: { id: markId, songId: id },
    });
    return this.get(id, userId);
  }
}
