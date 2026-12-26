import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccessService } from '../access/access.service';
import { GuestAuthService, GuestProfile } from '../guest-auth/guest-auth.service';
import { StartSessionDto, SuggestDto } from './dto/suggestion.dto';
import { normalizeOptions, SessionOptions } from './session-options';

// Те, що бачить власник про свою активну сесію.
export interface SessionInfo {
  id: string;
  wheelId: string;
  wheelName: string;
  options: SessionOptions;
  /** Скільки фільмів уже запропонували гості. */
  count: number;
  /** Скільки всього голосів зібрано (режим 'votes'; інакше 0). */
  voteCount: number;
  createdAt: Date;
}

/** Гість, показаний біля голосу: аватарка + нік із Discord. */
export interface GuestBadge {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/** Один фільм, уже доданий гостями в колесо сесії. */
export interface SuggestedEntry {
  movieId: string;
  /** Ім'я гостя в режимі 'once' (якщо питали); у режимі 'votes' — null. */
  guestName: string | null;
  /** Хто проголосував; у режимі 'once' завжди порожньо. */
  voters: GuestBadge[];
}

// Блок пропонування у відповіді публічного посилання. null → сесії немає,
// і сторінка працює як раніше: просто перегляд списку.
export interface PublicSuggestState {
  wheelName: string;
  options: SessionOptions;
  /** Чи налаштований Discord-логін на сервері — без нього немає кнопки входу. */
  discordEnabled: boolean;
  suggested: SuggestedEntry[];
}

// Підвантаження голосів разом із пропозицією — однаково і для читання, і для
// відповіді на голос, щоб фронт завжди отримував ту саму форму запису.
const VOTES_INCLUDE = {
  votes: {
    orderBy: { createdAt: 'asc' },
    select: { guest: { select: { id: true, name: true, avatarUrl: true } } },
  },
} satisfies Prisma.SuggestionInclude;

type SuggestionWithVotes = {
  movieId: string;
  guestName: string | null;
  votes: { guest: GuestBadge }[];
};

function toEntry(s: SuggestionWithVotes): SuggestedEntry {
  return {
    movieId: s.movieId,
    guestName: s.guestName,
    voters: s.votes.map((v) => v.guest),
  };
}

@Injectable()
export class SuggestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly guests: GuestAuthService,
    private readonly access: AccessService,
  ) {}

  // ── Бік власника ──────────────────────────────────────────────────────────

  /** Активна сесія користувача (closedAt = null) або null. */
  async getActive(userId: string): Promise<SessionInfo | null> {
    const session = await this.prisma.suggestionSession.findFirst({
      where: { userId, closedAt: null },
      orderBy: { createdAt: 'desc' },
      include: {
        wheel: { select: { name: true } },
        _count: { select: { suggestions: true } },
      },
    });
    if (!session) return null;

    const options = normalizeOptions(session.options);
    const voteCount =
      options.mode === 'votes'
        ? await this.prisma.suggestionVote.count({
            where: { suggestion: { sessionId: session.id } },
          })
        : 0;

    return {
      id: session.id,
      wheelId: session.wheelId,
      wheelName: session.wheel.name,
      options,
      count: session._count.suggestions,
      voteCount,
      createdAt: session.createdAt,
    };
  }

  /**
   * Запускає сесію: колесо або вибирається зі своїх (wheelId), або створюється
   * за назвою (wheelName). Попередня активна сесія при цьому закривається —
   * активна завжди одна, інакше незрозуміло, в яке колесо йдуть пропозиції.
   */
  async start(userId: string, dto: StartSessionDto): Promise<SessionInfo> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { shareToken: true },
    });
    // Без публічного посилання пропонувати нікому: гість просто не зайде.
    if (!user?.shareToken) {
      throw new BadRequestException('Спочатку створи публічне посилання');
    }

    const options = normalizeOptions(dto.options);
    // Режим голосування тримається на Discord-логіні: без ключів гість не
    // зможе назватися, тож і сесію таку запускати нема сенсу.
    if (options.mode === 'votes' && !this.guests.enabled) {
      throw new BadRequestException(
        'Discord-логін не налаштований на сервері — режим голосування недоступний',
      );
    }

    let wheelId = dto.wheelId;
    if (wheelId) {
      const wheel = await this.prisma.wheel.findUnique({ where: { id: wheelId } });
      if (!wheel) throw new NotFoundException('Колесо не знайдено');
      if (wheel.userId !== userId) throw new ForbiddenException();
    } else if (dto.wheelName?.trim()) {
      const wheel = await this.prisma.wheel.create({
        data: { userId, name: dto.wheelName.trim() },
      });
      wheelId = wheel.id;
    } else {
      throw new BadRequestException('Обери колесо або вкажи назву нового');
    }

    await this.closeAll(userId);

    const session = await this.prisma.suggestionSession.create({
      data: { userId, wheelId, options: { ...options } },
      include: {
        wheel: { select: { name: true } },
        _count: { select: { suggestions: true } },
      },
    });

    return {
      id: session.id,
      wheelId: session.wheelId,
      wheelName: session.wheel.name,
      options: normalizeOptions(session.options),
      count: session._count.suggestions,
      voteCount: 0,
      createdAt: session.createdAt,
    };
  }

  /** Закриває пропонування: набране колесо лишається, кнопки в гостя зникають. */
  async close(userId: string) {
    await this.closeAll(userId);
    return { ok: true };
  }

  private closeAll(userId: string) {
    return this.prisma.suggestionSession.updateMany({
      where: { userId, closedAt: null },
      data: { closedAt: new Date() },
    });
  }

  // ── Бік гостя (по токену публічного посилання) ────────────────────────────

  /**
   * Стан пропонування для сторінки гостя. Приймає id власника, якого
   * публічний контролер уже знайшов по токену.
   */
  async publicState(ownerId: string): Promise<PublicSuggestState | null> {
    const session = await this.prisma.suggestionSession.findFirst({
      where: { userId: ownerId, closedAt: null },
      orderBy: { createdAt: 'desc' },
      include: {
        wheel: { select: { name: true } },
        suggestions: {
          orderBy: { createdAt: 'asc' },
          select: { movieId: true, guestName: true, ...VOTES_INCLUDE },
        },
      },
    });
    if (!session) return null;
    return {
      wheelName: session.wheel.name,
      options: normalizeOptions(session.options),
      discordEnabled: this.guests.enabled,
      suggested: session.suggestions.map(toEntry),
    };
  }

  /**
   * Пропозиція від гостя (режим 'once'): створює запис Suggestion і одразу
   * кладе фільм у колесо сесії. Ідемпотентно — якщо фільм уже запропонували
   * (наприклад, двоє натиснули одночасно), нічого не міняємо.
   *
   * Повертає, як і голосування, свіжий стан сесії цілком: так сторінка гостя
   * бачить і чужі дії, що сталися між її оновленнями.
   */
  async suggest(token: string, dto: SuggestDto): Promise<PublicSuggestState | null> {
    const { session, options } = await this.openSession(token);
    if (options.mode !== 'once') {
      throw new BadRequestException('У цій сесії фільми додають голосуванням');
    }

    const guestName = options.askName ? dto.guestName?.trim() || null : null;
    if (options.requireName && !guestName) {
      throw new BadRequestException('Вкажи своє ім’я');
    }

    const movie = await this.findLibraryMovie(session.userId, dto.movieId);

    const existing = await this.prisma.suggestion.findUnique({
      where: { sessionId_movieId: { sessionId: session.id, movieId: movie.id } },
      select: { id: true },
    });

    if (!existing) {
      await this.prisma.$transaction([
        this.prisma.suggestion.create({
          data: { sessionId: session.id, movieId: movie.id, guestName },
        }),
        this.prisma.wheelItem.upsert({
          where: { wheelId_movieId: { wheelId: session.wheelId, movieId: movie.id } },
          create: { wheelId: session.wheelId, movieId: movie.id },
          update: {},
        }),
        this.prisma.wheel.update({
          where: { id: session.wheelId },
          data: { updatedAt: new Date() },
        }),
      ]);
    }

    return this.publicState(session.userId);
  }

  /**
   * Голос гостя за фільм (режим 'votes'). Перший голос заводить пропозицію і
   * кладе фільм у колесо, кожен наступний лише збільшує вагу сектора —
   * вага позиції дорівнює кількості голосів.
   *
   * Якщо опція multiVote вимкнена, голос у гостя один на всю сесію: клік по
   * іншому фільму переносить його туди, як радіокнопка.
   */
  async vote(
    token: string,
    guest: GuestProfile,
    movieId: string,
  ): Promise<PublicSuggestState | null> {
    const { session, options } = await this.openSession(token, 'votes');
    const movie = await this.findLibraryMovie(session.userId, movieId);

    const suggestion = await this.ensureSuggestion(session.id, movie.id);

    if (!options.multiVote) {
      await this.dropOtherVotes(session.id, session.wheelId, guest.id, suggestion.id);
    }

    try {
      await this.prisma.suggestionVote.create({
        data: { suggestionId: suggestion.id, guestId: guest.id },
      });
    } catch (e) {
      // Подвійний клік або друга вкладка — голос уже стоїть, це не помилка.
      if (!isUniqueViolation(e)) throw e;
    }

    await this.syncWheel(session.wheelId, suggestion.id, movie.id);
    return this.publicState(session.userId);
  }

  /**
   * Зняття свого голосу. Коли знято останній, фільм зникає з колеса разом із
   * пропозицією — інакше в колесі лишалися б сектори, за які ніхто не голосує.
   */
  async unvote(
    token: string,
    guest: GuestProfile,
    movieId: string,
  ): Promise<PublicSuggestState | null> {
    const { session } = await this.openSession(token, 'votes');

    const suggestion = await this.prisma.suggestion.findUnique({
      where: { sessionId_movieId: { sessionId: session.id, movieId } },
      select: { id: true },
    });
    if (!suggestion) throw new NotFoundException('За цей фільм ще ніхто не голосував');

    await this.prisma.suggestionVote.deleteMany({
      where: { suggestionId: suggestion.id, guestId: guest.id },
    });

    await this.syncWheel(session.wheelId, suggestion.id, movieId);
    return this.publicState(session.userId);
  }

  /**
   * Знімає голоси гостя з усіх інших фільмів сесії — режим «один фільм на
   * гостя». Фільм, що лишився без голосів, при цьому покидає колесо.
   */
  private async dropOtherVotes(
    sessionId: string,
    wheelId: string,
    guestId: string,
    keepSuggestionId: string,
  ) {
    const previous = await this.prisma.suggestion.findMany({
      where: {
        sessionId,
        id: { not: keepSuggestionId },
        votes: { some: { guestId } },
      },
      select: { id: true, movieId: true },
    });
    if (!previous.length) return;

    await this.prisma.suggestionVote.deleteMany({
      where: { guestId, suggestionId: { in: previous.map((p) => p.id) } },
    });
    for (const p of previous) {
      await this.syncWheel(wheelId, p.id, p.movieId);
    }
  }

  // ── Внутрішнє ─────────────────────────────────────────────────────────────

  /** Токен посилання → активна сесія власника (+ перевірка режиму). */
  private async openSession(token: string, expected?: SessionOptions['mode']) {
    if (!token) throw new NotFoundException('Посилання недійсне');
    const owner = await this.prisma.user.findUnique({
      where: { shareToken: token },
      select: { id: true, role: true, blocked: true, modules: true },
    });
    // Власника заблоковано або йому вимкнули «Кіно» — посилання закрите.
    if (!owner || !this.access.has(owner, 'movies')) {
      throw new NotFoundException('Посилання недійсне або відкликане');
    }

    const session = await this.prisma.suggestionSession.findFirst({
      where: { userId: owner.id, closedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!session) throw new BadRequestException('Пропонування вже закрите');

    const options = normalizeOptions(session.options);
    if (expected && options.mode !== expected) {
      throw new BadRequestException('У цій сесії голосування не увімкнене');
    }
    return { session, options };
  }

  /**
   * Пропонувати й голосувати можна лише за фільми з бібліотеки власника —
   * своїх слів гість не додає, тож isCustom-записи сюди не пускаємо.
   */
  private async findLibraryMovie(ownerId: string, movieId: string) {
    const movie = await this.prisma.movie.findUnique({
      where: { id: movieId },
      select: { id: true, userId: true, isCustom: true },
    });
    if (!movie || movie.userId !== ownerId || movie.isCustom) {
      throw new NotFoundException('Фільм не знайдено');
    }
    return movie;
  }

  /** Пропозиція для фільму в сесії: наявна або щойно створена. */
  private async ensureSuggestion(sessionId: string, movieId: string) {
    const existing = await this.prisma.suggestion.findUnique({
      where: { sessionId_movieId: { sessionId, movieId } },
      select: { id: true },
    });
    if (existing) return existing;
    try {
      return await this.prisma.suggestion.create({
        data: { sessionId, movieId },
        select: { id: true },
      });
    } catch (e) {
      // Двоє проголосували одночасно — переможець гонки вже створив запис.
      if (!isUniqueViolation(e)) throw e;
      return this.prisma.suggestion.findUniqueOrThrow({
        where: { sessionId_movieId: { sessionId, movieId } },
        select: { id: true },
      });
    }
  }

  /**
   * Приводить колесо у відповідність до кількості голосів: вага сектора = голоси,
   * нуль голосів = фільма в колесі немає (разом із самою пропозицією).
   */
  private async syncWheel(wheelId: string, suggestionId: string, movieId: string): Promise<void> {
    const votes = await this.prisma.suggestionVote.count({ where: { suggestionId } });

    if (votes === 0) {
      // Прибираємо разом: і пропозицію, і сектор у колесі.
      await this.prisma.$transaction([
        this.prisma.suggestion.deleteMany({ where: { id: suggestionId } }),
        this.prisma.wheelItem.deleteMany({ where: { wheelId, movieId } }),
        this.prisma.wheel.update({ where: { id: wheelId }, data: { updatedAt: new Date() } }),
      ]);
      return;
    }

    await this.prisma.$transaction([
      this.prisma.wheelItem.upsert({
        where: { wheelId_movieId: { wheelId, movieId } },
        create: { wheelId, movieId, weight: votes },
        update: { weight: votes },
      }),
      this.prisma.wheel.update({ where: { id: wheelId }, data: { updatedAt: new Date() } }),
    ]);
  }
}

/** Порушення унікального індексу — звична гонка двох одночасних кліків. */
function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}
