import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CardDto } from './dto/cards.dto';
import { nextReview } from './cards-review';
import { MAX_IMPORT_CARDS, parseImport } from './cards-import';

const WITH_MEANINGS = {
  meanings: { orderBy: { position: 'asc' as const } },
};

const clean = (v?: string | null): string | null => {
  const s = (v ?? '').trim();
  return s ? s : null;
};

/** Зводить дані форми до того, що лягає в БД: без порожніх значень і тегів. */
export function normalizeCard(dto: CardDto) {
  const word = dto.word.trim().replace(/\s+/g, ' ');
  const transcription = clean(dto.transcription);
  const tags = [
    ...new Set(
      (dto.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean),
    ),
  ];
  const meanings = (dto.meanings ?? [])
    .map((m) => ({
      definition: clean(m.definition),
      translation: clean(m.translation),
      definitionTranslation: clean(m.definitionTranslation),
    }))
    .filter((m) => m.definition || m.translation || m.definitionTranslation)
    .map((m, position) => ({ ...m, position }));
  return { word, transcription, tags, meanings };
}

@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string) {
    return this.prisma.card.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: WITH_MEANINGS,
    });
  }

  private async assertOwned(id: string, userId: string) {
    const card = await this.prisma.card.findUnique({ where: { id } });
    if (!card) throw new NotFoundException('Картку не знайдено');
    if (card.userId !== userId) throw new ForbiddenException();
    return card;
  }

  /** Одне слово — одна картка: кілька значень живуть усередині неї. */
  private async assertUnique(userId: string, word: string, exceptId?: string) {
    const clash = await this.prisma.card.findFirst({
      where: {
        userId,
        word: { equals: word, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
    });
    if (clash) {
      throw new ConflictException(
        `Слово «${clash.word}» уже є в пулі — додай нове значення до його картки`,
      );
    }
  }

  async create(userId: string, dto: CardDto) {
    const { word, transcription, tags, meanings } = normalizeCard(dto);
    if (!word) throw new ForbiddenException('Порожнє слово');
    await this.assertUnique(userId, word);
    return this.prisma.card.create({
      data: {
        userId,
        word,
        transcription,
        tags,
        meanings: { create: meanings },
      },
      include: WITH_MEANINGS,
    });
  }

  /** Повна заміна вмісту картки; прогрес повторення не чіпаємо. */
  async update(id: string, userId: string, dto: CardDto) {
    await this.assertOwned(id, userId);
    const { word, transcription, tags, meanings } = normalizeCard(dto);
    if (!word) throw new ForbiddenException('Порожнє слово');
    await this.assertUnique(userId, word, id);
    return this.prisma.card.update({
      where: { id },
      data: {
        word,
        transcription,
        tags,
        meanings: { deleteMany: {}, create: meanings },
      },
      include: WITH_MEANINGS,
    });
  }

  async remove(id: string, userId: string) {
    await this.assertOwned(id, userId);
    await this.prisma.card.delete({ where: { id } });
    return { ok: true };
  }

  /** Відповідь у грі: пересуває картку між коробками (див. cards-review.ts). */
  async review(id: string, userId: string, correct: boolean) {
    const card = await this.assertOwned(id, userId);
    return this.prisma.card.update({
      where: { id },
      data: nextReview(card, correct, new Date()),
      include: WITH_MEANINGS,
    });
  }

  /**
   * Імпорт із JSON: додає лише нові слова, наявні в пулі не чіпає.
   * Усе або нічого — щоб невдалий імпорт не лишив пів файлу.
   */
  async importMany(userId: string, raw: unknown) {
    const parsed = parseImport(raw);
    if (!parsed) {
      throw new BadRequestException(
        'У файлі має бути список слів: { "cards": [ { "word": "…" } ] }',
      );
    }
    if (parsed.cards.length > MAX_IMPORT_CARDS) {
      throw new BadRequestException(
        `Забагато слів у файлі: найбільше ${MAX_IMPORT_CARDS} за раз`,
      );
    }
    const existing = await this.prisma.card.findMany({
      where: { userId },
      select: { word: true },
    });
    const have = new Set(existing.map((c) => c.word.toLowerCase()));
    const fresh = parsed.cards.filter((c) => !have.has(c.word.toLowerCase()));
    if (fresh.length) {
      await this.prisma.$transaction(
        fresh.map(({ word, transcription, tags, meanings, progress }) =>
          this.prisma.card.create({
            data: {
              userId,
              word,
              transcription,
              tags,
              ...progress,
              meanings: { create: meanings },
            },
          }),
        ),
      );
    }
    return {
      added: fresh.length,
      existing: parsed.cards.length - fresh.length,
      repeated: parsed.repeated,
      invalid: parsed.invalid,
    };
  }
}
