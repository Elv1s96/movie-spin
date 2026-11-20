import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes, randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  AddBingoItemDto,
  cleanBingoText,
  CreateBingoBoardDto,
  ResetBingoMarksDto,
  SetBingoMarkDto,
  UpdateBingoBoardDto,
} from './dto/bingo.dto';

// Запис публічний, тож обмежуємо розмір дошки, щоб її не можна було
// роздути до безкінечності.
export const MAX_BINGO_ITEMS = 200;

// 11 символів base64url ≈ 66 біт випадковості: посилання коротке, а вгадати
// чужу дошку перебором нереально. 64 символи ділять 256 без остачі, тож
// `байт & 63` дає рівномірний розподіл без відкидання.
const TOKEN_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const TOKEN_LENGTH = 11;

function generateToken(): string {
  const bytes = randomBytes(TOKEN_LENGTH);
  let token = '';
  for (const b of bytes) token += TOKEN_ALPHABET[b & 63];
  return token;
}

// Ключ для пошуку дублікатів: без регістру й зайвих пробілів.
// «  Хтось   ЗАПІЗНИВСЯ » і «хтось запізнився» — один варіант.
function normalizeText(text: string): string {
  return cleanBingoText(text).toLowerCase();
}

// Вільний центр можливий лише там, де центр є, — на непарній дошці.
function effectiveFreeCenter(size: number, freeCenter: boolean): boolean {
  return size % 2 === 1 && freeCenter;
}

const ITEM_SELECT = { id: true, text: true, createdAt: true } as const;

// Внутрішній id дошки назовні не віддаємо: клієнт адресує її лише токеном.
const BOARD_SELECT = {
  token: true,
  title: true,
  size: true,
  freeCenter: true,
  mode: true,
  sharedCard: true,
  createdAt: true,
  updatedAt: true,
  items: { select: ITEM_SELECT, orderBy: { createdAt: 'asc' } },
} as const satisfies Prisma.BingoBoardSelect;

// Спільна табличка режиму 'shared'. Як і особиста на клієнті — знімок
// текстів, а не id варіантів: видалення варіанта з набору її не ламає.
export interface SharedBingoCard {
  id: string;
  size: number;
  freeCenter: boolean;
  /** Тексти клітинок рядками; null — вільна клітинка в центрі. */
  cells: (string | null)[];
  /** Закреслені індекси (вільна клітинка сюди не входить). */
  marked: number[];
}

// Json із бази не довіряємо наосліп: якщо форма не та, вважаємо, що
// таблички немає, — її просто сформують заново.
function readCard(value: Prisma.JsonValue | null): SharedBingoCard | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const c = value as Record<string, unknown>;
  if (
    typeof c.id !== 'string' ||
    typeof c.size !== 'number' ||
    typeof c.freeCenter !== 'boolean' ||
    !Array.isArray(c.cells) ||
    c.cells.length !== c.size * c.size ||
    !Array.isArray(c.marked)
  ) {
    return null;
  }
  return c as unknown as SharedBingoCard;
}

function freeIndex(size: number, freeCenter: boolean): number | null {
  return freeCenter && size % 2 === 1 ? Math.floor((size * size) / 2) : null;
}

// Відповідь, коли клієнт діє над табличкою, якої вже немає (її сформували
// заново або дошку перевели в інший режим). Клієнт підтягує свіжий стан.
function cardChanged(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: 'card_changed',
    message: 'Табличку щойно змінили — оновлюємо',
  });
}

type BoardRow = Prisma.BingoBoardGetPayload<{ select: typeof BOARD_SELECT }>;

@Injectable()
export class BingoService {
  constructor(private readonly prisma: PrismaService) {}

  // Скільки варіантів потрібно, щоб заповнити табличку. Рахуємо тут, щоб
  // правило вільного центру жило в одному місці, а фронт не дублював його.
  //
  // Спільну табличку віддаємо лише в режимі 'shared'. У 'personal' вона може
  // лишатися в базі після перемикання режиму туди й назад, але не показується.
  private present(board: BoardRow) {
    const requiredCount = board.size * board.size - (board.freeCenter ? 1 : 0);
    const sharedCard =
      board.mode === 'shared' ? readCard(board.sharedCard) : null;
    return { ...board, sharedCard, requiredCount };
  }

  // Блокує рядок дошки до кінця транзакції: закреслення від кількох людей
  // одночасно застосовуються строго по черзі й не перезаписують одне одного.
  private async lockBoard(tx: Prisma.TransactionClient, token: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "BingoBoard" WHERE token = ${token} FOR UPDATE`;
    if (!rows.length) throw new NotFoundException('Дошку не знайдено');
    return tx.bingoBoard.findUniqueOrThrow({
      where: { id: rows[0].id },
      select: { ...BOARD_SELECT, id: true },
    });
  }

  private async findBoardId(token: string): Promise<string> {
    const board = await this.prisma.bingoBoard.findUnique({
      where: { token },
      select: { id: true },
    });
    if (!board) throw new NotFoundException('Дошку не знайдено');
    return board.id;
  }

  async create(dto: CreateBingoBoardDto) {
    const size = dto.size ?? 5;
    const freeCenter = effectiveFreeCenter(size, dto.freeCenter ?? true);
    const mode = dto.mode ?? 'personal';
    // Колізія 66-бітного токена практично неможлива, але унікальний індекс
    // однаково є — на випадок збігу просто пробуємо ще раз.
    for (let attempt = 0; ; attempt++) {
      try {
        const board = await this.prisma.bingoBoard.create({
          data: {
            token: generateToken(),
            title: dto.title,
            size,
            freeCenter,
            mode,
          },
          select: BOARD_SELECT,
        });
        return this.present(board);
      } catch (e) {
        const collision =
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002';
        if (!collision || attempt >= 4) throw e;
      }
    }
  }

  async findByToken(token: string) {
    const board = await this.prisma.bingoBoard.findUnique({
      where: { token },
      select: BOARD_SELECT,
    });
    if (!board) throw new NotFoundException('Дошку не знайдено');
    return this.present(board);
  }

  async update(token: string, dto: UpdateBingoBoardDto) {
    const current = await this.prisma.bingoBoard.findUnique({
      where: { token },
      select: { size: true, freeCenter: true, mode: true },
    });
    if (!current) throw new NotFoundException('Дошку не знайдено');
    const mode = dto.mode ?? current.mode;

    const size = dto.size ?? current.size;
    const freeCenter = effectiveFreeCenter(
      size,
      dto.freeCenter ?? current.freeCenter,
    );
    const board = await this.prisma.bingoBoard.update({
      where: { token },
      // Спільну табличку при зміні налаштувань не чіпаємо: як і особисту, її
      // можна дограти, а клієнт покаже підказку «застаріла».
      data: { size, freeCenter, mode },
      select: BOARD_SELECT,
    });
    return this.present(board);
  }

  async addItem(token: string, dto: AddBingoItemDto) {
    const boardId = await this.findBoardId(token);
    const key = normalizeText(dto.text);

    // Дошку редагують кілька людей одночасно. Блокуємо її рядок на час
    // транзакції, щоб перевірки ліміту й дубліката та вставка йшли строго
    // по черзі — інакше два однакові запити могли б обидва пройти.
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "BingoBoard" WHERE id = ${boardId} FOR UPDATE`;

      const items = await tx.bingoItem.findMany({
        where: { boardId },
        select: { id: true, text: true },
        orderBy: { createdAt: 'asc' },
      });

      const existing = items.find((i) => normalizeText(i.text) === key);
      if (existing) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: 'Такий варіант уже є',
          existingId: existing.id,
          existingText: existing.text,
        });
      }
      if (items.length >= MAX_BINGO_ITEMS) {
        throw new BadRequestException(
          `На дошці вже ${MAX_BINGO_ITEMS} варіантів — це максимум`,
        );
      }

      const item = await tx.bingoItem.create({
        data: { boardId, text: dto.text },
        select: ITEM_SELECT,
      });
      // Торкаємо дошку, щоб updatedAt відбивав будь-яку зміну набору.
      await tx.bingoBoard.update({
        where: { id: boardId },
        data: { updatedAt: new Date() },
      });
      return item;
    });
  }

  async removeItem(token: string, itemId: string) {
    const boardId = await this.findBoardId(token);
    // Фільтр і за boardId: з токеном однієї дошки не можна видалити варіант
    // іншої, навіть знаючи його id.
    const { count } = await this.prisma.bingoItem.deleteMany({
      where: { id: itemId, boardId },
    });
    if (!count) throw new NotFoundException('Варіант не знайдено');
    await this.prisma.bingoBoard.update({
      where: { id: boardId },
      data: { updatedAt: new Date() },
    });
    return { ok: true };
  }

  // ── Спільна табличка (режим 'shared') ──────────────────────────────────

  /** Формує (або переформовує) спільну табличку з поточного набору. */
  async formSharedCard(token: string) {
    return this.prisma.$transaction(async (tx) => {
      const board = await this.lockBoard(tx, token);
      if (board.mode !== 'shared') {
        throw new BadRequestException(
          'На цій дошці в кожного своя табличка — спільної немає',
        );
      }
      const free = freeIndex(board.size, board.freeCenter);
      const need = board.size * board.size - (free === null ? 0 : 1);
      if (board.items.length < need) {
        throw new BadRequestException(
          `Для таблички потрібно ${need} варіантів, зараз ${board.items.length}`,
        );
      }
      // Перемішуємо на сервері: табличка одна на всіх, тож чесність розкладки
      // не має залежати від того, чий браузер натиснув кнопку.
      const pool = board.items.map((i) => i.text);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = randomInt(i + 1);
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const cells: (string | null)[] = [];
      let k = 0;
      for (let i = 0; i < board.size * board.size; i++) {
        cells.push(i === free ? null : pool[k++]);
      }
      const card: SharedBingoCard = {
        id: generateToken(),
        size: board.size,
        freeCenter: free !== null,
        cells,
        marked: [],
      };
      const saved = await tx.bingoBoard.update({
        where: { id: board.id },
        data: { sharedCard: card as unknown as Prisma.InputJsonValue },
        select: BOARD_SELECT,
      });
      return this.present(saved);
    });
  }

  /** Закреслює чи знімає закреслення клітинки спільної таблички. */
  async setSharedMark(token: string, dto: SetBingoMarkDto) {
    return this.updateSharedCard(token, dto.cardId, (card) => {
      const free = freeIndex(card.size, card.freeCenter);
      if (
        dto.index < 0 ||
        dto.index >= card.cells.length ||
        dto.index === free
      ) {
        throw new BadRequestException('Такої клітинки немає');
      }
      const rest = card.marked.filter((i) => i !== dto.index);
      return dto.marked ? [...rest, dto.index] : rest;
    });
  }

  /** Знімає всі закреслення спільної таблички. */
  async resetSharedMarks(token: string, dto: ResetBingoMarksDto) {
    return this.updateSharedCard(token, dto.cardId, () => []);
  }

  private async updateSharedCard(
    token: string,
    cardId: string,
    nextMarked: (card: SharedBingoCard) => number[],
  ) {
    return this.prisma.$transaction(async (tx) => {
      const board = await this.lockBoard(tx, token);
      const card = board.mode === 'shared' ? readCard(board.sharedCard) : null;
      if (!card || card.id !== cardId) throw cardChanged();
      const next: SharedBingoCard = { ...card, marked: nextMarked(card) };
      const saved = await tx.bingoBoard.update({
        where: { id: board.id },
        data: { sharedCard: next as unknown as Prisma.InputJsonValue },
        select: BOARD_SELECT,
      });
      return this.present(saved);
    });
  }
}
