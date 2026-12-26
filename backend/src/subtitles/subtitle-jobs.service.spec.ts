/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call */
import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SubtitleJobsService } from './subtitle-jobs.service';
import {
  GeminiRateLimitError,
  GeminiService,
  SubtitleLine,
} from '../gemini/gemini.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateJobDto } from './dto/subtitles.dto';

// Черга працює лише з кількома методами Prisma — підміняємо їх таблицею в пам'яті.
type Row = Record<string, any>;

function fakePrisma() {
  const rows: Row[] = [];
  let seq = 0;
  const matches = (r: Row, where: Row = {}) =>
    Object.entries(where).every(([k, v]) =>
      v && typeof v === 'object' && 'in' in v
        ? (v.in as unknown[]).includes(r[k])
        : r[k] === v,
    );
  const subtitleJob = {
    count: ({ where }: Row) =>
      Promise.resolve(rows.filter((r) => matches(r, where)).length),
    findFirst: ({ where }: Row) =>
      Promise.resolve(
        rows
          .filter((r) => matches(r, where))
          .sort((a, b) => a.createdAt - b.createdAt)[0] ?? null,
      ),
    findUnique: ({ where }: Row) =>
      Promise.resolve(rows.find((r) => r.id === where.id) ?? null),
    create: ({ data }: Row) => {
      const row = {
        id: `job${++seq}`,
        status: 'queued',
        done: 0,
        translations: {},
        failedIds: [],
        message: null,
        waitUntil: null,
        waitKind: null,
        createdAt: seq,
        finishedAt: null,
        ...data,
      };
      rows.push(row);
      return Promise.resolve(row);
    },
    update: ({ where, data }: Row) => {
      const row = rows.find((r) => r.id === where.id)!;
      Object.assign(row, data);
      return Promise.resolve(row);
    },
    updateMany: ({ where, data }: Row) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return Promise.resolve({ count: hit.length });
    },
  };
  return { rows, prisma: { subtitleJob } as unknown as PrismaService };
}

function dto(count: number): CreateJobDto {
  return {
    fileName: 'test.srt',
    prompt: 'переклади',
    kind: 'srt',
    cues: Array.from({ length: count }, (_, i) => ({
      head: [`${i + 1}`, '00:00:01,000 --> 00:00:02,000'],
      text: `line ${i}`,
    })),
  };
}

const ok = (lines: SubtitleLine[]) =>
  lines.map((l) => ({ id: l.id, text: `uk ${l.id}` }));

async function until(check: () => boolean, ms = 15000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('не дочекалися стану');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('SubtitleJobsService', () => {
  jest.setTimeout(30000);

  function setup(translate: jest.Mock) {
    const { rows, prisma } = fakePrisma();
    const gemini = {
      translate,
      lastModel: 'm1',
      models: ['m1', 'm2'],
    } as unknown as GeminiService;
    return { rows, service: new SubtitleJobsService(prisma, gemini) };
  }

  it('перекладає файл частинами й передає контекст попередньої частини', async () => {
    const translate = jest.fn((_p: string, lines: SubtitleLine[]) =>
      Promise.resolve(ok(lines)),
    );
    const { rows, service } = setup(translate);
    await service.create('u1', dto(450));
    await until(() => rows[0].status === 'done');

    expect(translate).toHaveBeenCalledTimes(3); // 200 + 200 + 50
    expect(rows[0].done).toBe(450);
    expect(Object.keys(rows[0].translations)).toHaveLength(450);
    expect(translate.mock.calls[0][2]).toEqual([]);
    expect(translate.mock.calls[1][2]).toHaveLength(6);
    expect(translate.mock.calls[1][2][5]).toEqual({
      source: 'line 199',
      translation: 'uk 199',
    });
  });

  it('на ліміті стає на паузу з часом продовження, а потім доробляє сам', async () => {
    let calls = 0;
    const translate = jest.fn((_p: string, lines: SubtitleLine[]) => {
      calls++;
      if (calls === 2) {
        return Promise.reject(new GeminiRateLimitError(300, true));
      }
      return Promise.resolve(ok(lines));
    });
    const { rows, service } = setup(translate);
    await service.create('u1', dto(250));

    await until(() => rows[0].status === 'waiting');
    expect(rows[0].waitKind).toBe('day');
    expect(rows[0].waitUntil.getTime()).toBeGreaterThan(Date.now());
    // Перша частина вже збережена — пауза її не губить.
    expect(rows[0].done).toBe(200);

    await until(() => rows[0].status === 'done');
    expect(rows[0].done).toBe(250);
    expect(rows[0].waitUntil).toBeNull();
  });

  it('якщо модель губить репліки — ділить частину, а вперту репліку лишає оригіналом', async () => {
    const translate = jest.fn((_p: string, lines: SubtitleLine[]) => {
      if (lines.some((l) => l.id === 3)) {
        return Promise.reject(new BadGatewayException('неповна відповідь'));
      }
      return Promise.resolve(ok(lines));
    });
    const { rows, service } = setup(translate);
    await service.create('u1', dto(8));
    await until(() => rows[0].status === 'done');

    expect(rows[0].failedIds).toEqual([3]);
    expect(Object.keys(rows[0].translations)).toHaveLength(7);
    expect(rows[0].done).toBe(8);
  });

  it('помилка налаштувань валить завдання з поясненням, а «продовжити» доробляє решту', async () => {
    let broken = true;
    const translate = jest.fn((_p: string, lines: SubtitleLine[]) => {
      if (broken && lines[0].id >= 200) {
        return Promise.reject(new ServiceUnavailableException('ключ не той'));
      }
      return Promise.resolve(ok(lines));
    });
    const { rows, service } = setup(translate);
    await service.create('u1', dto(220));
    await until(() => rows[0].status === 'failed');
    expect(rows[0].message).toBe('ключ не той');
    expect(rows[0].done).toBe(200);

    broken = false;
    await service.resume(rows[0].id, 'u1');
    await until(() => rows[0].status === 'done');
    // Перекладені 200 реплік повторно не надсилались.
    expect(translate.mock.calls.at(-1)![1]).toHaveLength(20);
  });

  it('зупинене завдання не продовжується й не «воскресає»', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const translate = jest.fn(async (_p: string, lines: SubtitleLine[]) => {
      await gate;
      return ok(lines);
    });
    const { rows, service } = setup(translate);
    await service.create('u1', dto(300));
    await until(() => translate.mock.calls.length === 1);

    await service.cancel(rows[0].id, 'u1');
    release();
    await new Promise((r) => setTimeout(r, 200));

    expect(rows[0].status).toBe('cancelled');
    expect(translate).toHaveBeenCalledTimes(1);
  });

  it('після перезапуску підхоплює незавершене завдання з того ж місця', async () => {
    const translate = jest.fn((_p: string, lines: SubtitleLine[]) =>
      Promise.resolve(ok(lines)),
    );
    const { rows, service } = setup(translate);
    // Стан «бекенд упав посеред перекладу»: 80 реплік готові, статус running.
    rows.push({
      id: 'old',
      userId: 'u1',
      status: 'running',
      prompt: 'p',
      total: 100,
      done: 80,
      payload: { kind: 'srt', cues: dto(100).cues },
      translations: Object.fromEntries(
        Array.from({ length: 80 }, (_, i) => [i, `uk ${i}`]),
      ),
      failedIds: [],
      createdAt: 0,
    });
    service.onModuleInit();
    await until(() => rows[0].status === 'done');

    expect(translate).toHaveBeenCalledTimes(1);
    expect(translate.mock.calls[0][1]).toHaveLength(20);
    expect(rows[0].done).toBe(100);
  });
});
