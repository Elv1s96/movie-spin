import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  ContextPair,
  GeminiRateLimitError,
  GeminiService,
  GeminiUnavailableError,
  SubtitleLine,
} from '../gemini/gemini.service';
import { CreateJobDto } from './dto/subtitles.dto';

/**
 * Реплік в одному запиті. Денний ліміт Gemini рахується в запитах (на
 * безкоштовному тарифі їх одиниці-десятки), тож частини великі: серія — це
 * 3–5 запитів. Якщо модель щось губить, частина ділиться навпіл.
 */
const CHUNK_SIZE = 200;
/** Скільки останніх перекладених пар передаємо наступній частині для узгодження стилю. */
const CONTEXT_PAIRS = 6;
/** Завдань одного користувача в роботі одночасно. */
const MAX_ACTIVE_JOBS = 30;
/** Після стількох невдалих спроб зв'язку поспіль завдання падає з помилкою. */
const MAX_NETWORK_TRIES = 8;

const ACTIVE = ['queued', 'running', 'waiting'];

export interface StoredCue {
  head: string[];
  text: string;
}

interface JobPayload {
  kind: 'srt' | 'plain';
  cues: StoredCue[];
  plainLines?: string[];
  plainIndex?: number[];
}

/** Завдання зупинили, видалили чи поставили в чергу заново — поточний прохід кидаємо. */
class Stopped extends Error {}

/** Стан одного проходу по завданню; у БД пишеться після кожної частини. */
interface Run {
  id: string;
  prompt: string;
  cues: StoredCue[];
  total: number;
  translations: Map<number, string>;
  failed: Set<number>;
  networkTries: number;
}

// Поля списку: без важких payload/translations/prompt.
const LIST_SELECT = {
  id: true,
  fileName: true,
  presetName: true,
  status: true,
  total: true,
  done: true,
  failedIds: true,
  message: true,
  waitUntil: true,
  waitKind: true,
  createdAt: true,
  finishedAt: true,
} satisfies Prisma.SubtitleJobSelect;

/**
 * Фонова черга перекладу. Завдання виконуються по одному (квота ключа спільна),
 * у порядку створення. Увесь прогрес лежить у БД, тож користувач може піти з
 * сайту, а після перезапуску бекенду черга продовжує з того ж місця.
 */
@Injectable()
export class SubtitleJobsService implements OnModuleInit {
  private readonly logger = new Logger(SubtitleJobsService.name);
  private looping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly gemini: GeminiService,
  ) {}

  /** Підхоплюємо завдання, що лишилися незавершеними до перезапуску. */
  onModuleInit() {
    this.kick();
  }

  // ---------- API ----------

  list(userId: string) {
    return this.prisma.subtitleJob.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: LIST_SELECT,
    });
  }

  /** Повне завдання з текстами — для попереднього перегляду й завантаження файлу. */
  async detail(id: string, userId: string) {
    const job = await this.owned(id, userId);
    const payload = job.payload as unknown as JobPayload;
    return {
      id: job.id,
      fileName: job.fileName,
      status: job.status,
      kind: payload.kind,
      cues: payload.cues,
      plainLines: payload.plainLines,
      plainIndex: payload.plainIndex,
      translations: job.translations,
      failedIds: job.failedIds,
    };
  }

  async create(userId: string, dto: CreateJobDto) {
    const total = dto.cues.filter((c) => c.text.trim()).length;
    if (!total) throw new BadRequestException('У файлі немає реплік');
    if (dto.kind === 'plain' && dto.plainIndex?.length !== dto.cues.length) {
      throw new BadRequestException('Некоректна структура текстового файлу');
    }
    const active = await this.prisma.subtitleJob.count({
      where: { userId, status: { in: ACTIVE } },
    });
    if (active >= MAX_ACTIVE_JOBS) {
      throw new BadRequestException(
        `У черзі вже ${active} файлів — дочекайся, поки частина перекладеться`,
      );
    }

    const payload: JobPayload = {
      kind: dto.kind,
      cues: dto.cues.map((c) => ({ head: c.head, text: c.text })),
      ...(dto.kind === 'plain'
        ? { plainLines: dto.plainLines ?? [], plainIndex: dto.plainIndex }
        : {}),
    };
    const job = await this.prisma.subtitleJob.create({
      data: {
        userId,
        fileName: dto.fileName.trim(),
        presetName: dto.presetName?.trim() || null,
        prompt: dto.prompt,
        total,
        payload: payload as unknown as Prisma.InputJsonValue,
      },
      select: LIST_SELECT,
    });
    this.kick();
    return job;
  }

  async cancel(id: string, userId: string) {
    const job = await this.owned(id, userId);
    if (!ACTIVE.includes(job.status)) return { ok: true };
    await this.prisma.subtitleJob.update({
      where: { id },
      data: {
        status: 'cancelled',
        waitUntil: null,
        waitKind: null,
        message: null,
      },
    });
    return { ok: true };
  }

  /** Повертає зупинене чи впале завдання в чергу: перекладене лишається, решта — заново. */
  async resume(id: string, userId: string) {
    const job = await this.owned(id, userId);
    if (ACTIVE.includes(job.status)) return { ok: true };
    await this.prisma.subtitleJob.update({
      where: { id },
      data: {
        status: 'queued',
        message: null,
        waitUntil: null,
        waitKind: null,
        finishedAt: null,
      },
    });
    this.kick();
    return { ok: true };
  }

  async remove(id: string, userId: string) {
    await this.owned(id, userId);
    await this.prisma.subtitleJob.delete({ where: { id } });
    return { ok: true };
  }

  private async owned(id: string, userId: string) {
    const job = await this.prisma.subtitleJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException('Завдання не знайдено');
    if (job.userId !== userId) throw new ForbiddenException();
    return job;
  }

  // ---------- Черга ----------

  /** Запускає цикл обробки, якщо він ще не працює. */
  private kick() {
    if (this.looping) return;
    this.looping = true;
    void this.loop()
      .catch((e) => this.logger.error('Черга субтитрів упала', e))
      .finally(() => {
        this.looping = false;
        // Завдання могло з'явитися між останньою перевіркою і виходом із циклу.
        void this.prisma.subtitleJob
          .count({ where: { status: { in: ACTIVE } } })
          .then((n) => n && this.kick())
          .catch(() => undefined);
      });
  }

  private async loop() {
    for (;;) {
      const job = await this.prisma.subtitleJob.findFirst({
        where: { status: { in: ACTIVE } },
        orderBy: { createdAt: 'asc' },
      });
      if (!job) return;

      try {
        await this.runJob(job);
      } catch (e) {
        if (e instanceof Stopped) continue;
        const message =
          e instanceof HttpException
            ? e.message
            : 'Внутрішня помилка під час перекладу';
        this.logger.error(`Завдання ${job.id} впало: ${message}`, e);
        const saved = await this.save(job.id, {
          status: 'failed',
          message,
          waitUntil: null,
          waitKind: null,
          finishedAt: new Date(),
        });
        // Не змогли навіть записати помилку (БД лежить) — не крутимось вхолосту.
        if (!saved) await sleep(5000);
      }
    }
  }

  private async runJob(job: {
    id: string;
    prompt: string;
    total: number;
    payload: Prisma.JsonValue;
    translations: Prisma.JsonValue;
  }) {
    const payload = job.payload as unknown as JobPayload;
    const run: Run = {
      id: job.id,
      prompt: job.prompt,
      cues: payload.cues,
      total: job.total,
      translations: new Map(
        Object.entries((job.translations ?? {}) as Record<string, string>).map(
          ([k, v]) => [Number(k), v],
        ),
      ),
      // Невдалі з минулого проходу пробуємо ще раз.
      failed: new Set(),
      networkTries: 0,
    };

    const started = await this.save(run.id, {
      status: 'running',
      message: null,
      waitUntil: null,
      waitKind: null,
      failedIds: [],
      done: run.translations.size,
    });
    if (!started) throw new Stopped();

    const pending: SubtitleLine[] = [];
    run.cues.forEach((cue, id) => {
      if (cue.text.trim() && !run.translations.has(id)) {
        pending.push({ id, text: cue.text });
      }
    });

    for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
      await this.translateGroup(run, pending.slice(i, i + CHUNK_SIZE));
    }

    await this.save(run.id, {
      status: 'done',
      done: run.total,
      waitUntil: null,
      waitKind: null,
      finishedAt: new Date(),
    });
  }

  /**
   * Перекладає групу реплік. Ліміт чи обрив — чекає й повторює; якщо модель
   * загубила репліки або заблокувала запит — ділить групу навпіл; одиночну
   * репліку, що не далася, лишає оригіналом і позначає.
   */
  private async translateGroup(run: Run, lines: SubtitleLine[]): Promise<void> {
    for (;;) {
      await this.assertActive(run.id);
      try {
        const out = await this.gemini.translate(
          run.prompt,
          lines,
          this.contextBefore(run, lines[0].id),
        );
        out.forEach((l) => run.translations.set(l.id, l.text));
        run.networkTries = 0;
        await this.saveProgress(run);
        return;
      } catch (e) {
        if (e instanceof GeminiRateLimitError) {
          // +5 с запасу, щоб не влучити в ту саму секунду скидання квоти.
          await this.wait(
            run,
            e.retryAfterMs + 5000,
            e.daily ? 'day' : 'minute',
          );
          continue;
        }
        if (e instanceof GeminiUnavailableError) {
          run.networkTries++;
          if (run.networkTries > MAX_NETWORK_TRIES) throw e;
          await this.wait(
            run,
            Math.min(30_000 * 2 ** (run.networkTries - 1), 10 * 60_000),
            'network',
          );
          continue;
        }
        const splittable =
          e instanceof BadGatewayException ||
          e instanceof UnprocessableEntityException;
        if (!splittable) throw e;

        if (lines.length === 1) {
          run.failed.add(lines[0].id);
          await this.saveProgress(run);
          return;
        }
        const mid = Math.ceil(lines.length / 2);
        await this.translateGroup(run, lines.slice(0, mid));
        await this.translateGroup(run, lines.slice(mid));
        return;
      }
    }
  }

  /** Останні перекладені репліки перед цією групою — контекст для моделі. */
  private contextBefore(run: Run, firstId: number): ContextPair[] {
    const pairs: ContextPair[] = [];
    for (let id = firstId - 1; id >= 0 && pairs.length < CONTEXT_PAIRS; id--) {
      const translation = run.translations.get(id);
      if (translation !== undefined) {
        pairs.unshift({ source: run.cues[id].text, translation });
      }
    }
    return pairs;
  }

  /** Ставить завдання на паузу до вказаного часу; користувач бачить, чому й до коли. */
  private async wait(run: Run, ms: number, kind: 'minute' | 'day' | 'network') {
    const until = new Date(Date.now() + ms);
    this.logger.warn(
      `Завдання ${run.id}: пауза (${kind}) до ${until.toISOString()}`,
    );
    const saved = await this.save(run.id, {
      status: 'waiting',
      waitUntil: until,
      waitKind: kind,
    });
    if (!saved) throw new Stopped();

    while (Date.now() < until.getTime()) {
      await sleep(Math.min(3000, until.getTime() - Date.now()));
      await this.assertActive(run.id);
    }
    const resumed = await this.save(run.id, {
      status: 'running',
      waitUntil: null,
      waitKind: null,
    });
    if (!resumed) throw new Stopped();
  }

  private saveProgress(run: Run) {
    // Якщо основна модель вичерпала ліміт і відповіла запасна — кажемо про це.
    const model = this.gemini.lastModel;
    const fallback = model && model !== this.gemini.models[0];
    return this.save(run.id, {
      message: fallback
        ? `Основна модель недоступна або вичерпала ліміт — перекладає запасна: ${model}.`
        : null,
      done: run.translations.size + run.failed.size,
      translations: Object.fromEntries(run.translations),
      failedIds: [...run.failed],
    });
  }

  /**
   * Пише лише в завдання, яке ще в роботі: зупинене чи видалене користувачем
   * не «воскресає» від запізнілого запису. false — завдання вже не наше.
   */
  private async save(
    id: string,
    data: Prisma.SubtitleJobUpdateManyMutationInput,
  ): Promise<boolean> {
    try {
      const res = await this.prisma.subtitleJob.updateMany({
        where: { id, status: { in: ACTIVE } },
        data,
      });
      return res.count > 0;
    } catch (e) {
      this.logger.error(`Не вдалося зберегти завдання ${id}`, e);
      return false;
    }
  }

  /** Кидає Stopped, якщо завдання зупинили, видалили чи перезапустили. */
  private async assertActive(id: string) {
    const job = await this.prisma.subtitleJob.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!job || (job.status !== 'running' && job.status !== 'waiting')) {
      throw new Stopped();
    }
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}
