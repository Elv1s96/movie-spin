/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument */
import { BadGatewayException, ForbiddenException } from '@nestjs/common';
import { CardsAutofillService } from './cards-autofill.service';
import { pickDefinitions, pickTranscription } from './dictionary.service';
import {
  GeminiRateLimitError,
  GeminiService,
  GeminiUnavailableError,
} from '../gemini/gemini.service';
import { BOX_INTERVAL_DAYS, MAX_BOX, nextReview } from './cards-review';
import { CardsService, normalizeCard } from './cards.service';
import { parseImport } from './cards-import';

const DAY = 24 * 60 * 60_000;
const now = new Date('2026-12-26T12:00:00Z');

describe('nextReview', () => {
  const state = (box: number, dueAt: Date) => ({
    box,
    dueAt,
    correct: 2,
    wrong: 1,
  });

  it('правильна відповідь у строк пересуває на коробку далі', () => {
    const r = nextReview(state(1, now), true, now);
    expect(r.box).toBe(2);
    expect(r.dueAt.getTime()).toBe(now.getTime() + BOX_INTERVAL_DAYS[2] * DAY);
    expect(r.correct).toBe(3);
    expect(r.wrong).toBe(1);
  });

  it('помилка повертає в коробку 0 і показує знову одразу', () => {
    const r = nextReview(state(4, new Date(now.getTime() + DAY)), false, now);
    expect(r.box).toBe(0);
    expect(r.dueAt).toEqual(now);
    expect(r.wrong).toBe(2);
  });

  it('правильна відповідь раніше строку коробку не міняє', () => {
    const due = new Date(now.getTime() + 3 * DAY);
    const r = nextReview(state(2, due), true, now);
    expect(r.box).toBe(2);
    expect(r.dueAt).toEqual(due);
    expect(r.correct).toBe(3);
  });

  it('далі останньої коробки не йде', () => {
    expect(nextReview(state(MAX_BOX, now), true, now).box).toBe(MAX_BOX);
  });
});

describe('normalizeCard', () => {
  it('чистить слово, теги й відкидає порожні значення', () => {
    const r = normalizeCard({
      word: '  give   up ',
      tags: [' Phrasal ', 'phrasal', ''],
      meanings: [
        { definition: ' ', translation: '' },
        { definition: 'to stop trying', translation: ' здаватися ' },
      ],
    });
    expect(r.word).toBe('give up');
    expect(r.tags).toEqual(['phrasal']);
    expect(r.meanings).toEqual([
      {
        definition: 'to stop trying',
        translation: 'здаватися',
        definitionTranslation: null,
        position: 0,
      },
    ]);
  });
});

describe('pickDefinitions', () => {
  const entries = [
    {
      meanings: [
        {
          partOfSpeech: 'noun',
          definitions: [{ definition: 'n1' }, { definition: 'n2' }],
        },
        { partOfSpeech: 'verb', definitions: [{ definition: 'v1' }] },
      ],
    },
  ];
  it('бере по колу з кожної частини мови', () => {
    expect(pickDefinitions(entries, 2)).toEqual(['n1', 'v1']);
    expect(pickDefinitions(entries, 5)).toEqual(['n1', 'v1', 'n2']);
  });
});

describe('CardsAutofillService', () => {
  function setup(geminiAnswer: unknown = [], allowed = true) {
    const gemini = {
      lastModel: 'fake-model',
      isAllowed: jest.fn(() => allowed),
      generateJson: jest.fn((..._args: unknown[]) =>
        Promise.resolve(geminiAnswer),
      ),
    };
    const dictionary = {
      definitions: jest.fn((_w: string, count: number) =>
        Promise.resolve(['dict one', 'dict two'].slice(0, count)),
      ),
      transcription: jest.fn().mockResolvedValue('/rʌn/'),
    };
    const service = new CardsAutofillService(
      gemini as unknown as GeminiService,
      dictionary,
    );
    return { service, gemini, dictionary };
  }

  it('лише словник — без запиту до Gemini', async () => {
    const { service, gemini } = setup();
    const r = await service.autofill('a@b.c', {
      word: 'run',
      sources: {
        translation: 'manual',
        definition: 'dictionary',
        definitionTranslation: 'manual',
      },
      count: 2,
      meanings: [{ translation: 'бігти' }],
    });
    expect(gemini.generateJson).not.toHaveBeenCalled();
    expect(r.model).toBeNull();
    expect(r.meanings).toEqual([
      {
        definition: 'dict one',
        translation: 'бігти',
        definitionTranslation: null,
      },
      {
        definition: 'dict two',
        translation: null,
        definitionTranslation: null,
      },
    ]);
  });

  it('усе через Gemini — один запит, поля з відповіді', async () => {
    const { service, gemini, dictionary } = setup([
      {
        id: 0,
        definition: 'to move fast',
        translation: 'бігти',
        definitionTranslation: 'швидко рухатись',
      },
    ]);
    const r = await service.autofill('a@b.c', {
      word: 'run',
      sources: {
        translation: 'gemini',
        definition: 'gemini',
        definitionTranslation: 'gemini',
      },
      count: 2,
    });
    expect(gemini.generateJson).toHaveBeenCalledTimes(1);
    expect(dictionary.definitions).not.toHaveBeenCalled();
    // Просили два значення, модель дала одне — порожнього другого немає.
    expect(r.meanings).toEqual([
      {
        definition: 'to move fast',
        translation: 'бігти',
        definitionTranslation: 'швидко рухатись',
      },
    ]);
    expect(r.model).toBe('fake-model');
  });

  it('ручне визначення: Gemini лише перекладає й не переписує його', async () => {
    const { service, gemini } = setup([
      {
        id: 0,
        definition: 'CHANGED',
        translation: 'кіт',
        definitionTranslation: 'мала тварина',
      },
    ]);
    const r = await service.autofill('a@b.c', {
      word: 'cat',
      sources: {
        translation: 'gemini',
        definition: 'manual',
        definitionTranslation: 'gemini',
      },
      meanings: [{ definition: 'a small animal' }],
    });
    const sent = JSON.parse((gemini.generateJson.mock.calls[0] as any[])[1]);
    expect(sent).toEqual({
      word: 'cat',
      meanings: [{ id: 0, definition: 'a small animal' }],
    });
    expect(r.meanings).toEqual([
      {
        definition: 'a small animal',
        translation: 'кіт',
        definitionTranslation: 'мала тварина',
      },
    ]);
  });

  it('словник + переклад Gemini: визначення зі словника йдуть у запит', async () => {
    const { service, gemini } = setup([
      { id: 0, definition: '', translation: 'один', definitionTranslation: '' },
    ]);
    const r = await service.autofill('a@b.c', {
      word: 'one',
      sources: {
        translation: 'gemini',
        definition: 'dictionary',
        definitionTranslation: 'manual',
      },
    });
    const sent = JSON.parse((gemini.generateJson.mock.calls[0] as any[])[1]);
    expect(sent.meanings).toEqual([{ id: 0, definition: 'dict one' }]);
    expect(r.meanings).toEqual([
      {
        definition: 'dict one',
        translation: 'один',
        definitionTranslation: null,
      },
    ]);
  });

  it('акаунт без доступу до Gemini отримує 403 ще до запитів', async () => {
    const { service, gemini, dictionary } = setup([], false);
    await expect(
      service.autofill('a@b.c', {
        word: 'run',
        sources: {
          translation: 'gemini',
          definition: 'dictionary',
          definitionTranslation: 'manual',
        },
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(dictionary.definitions).not.toHaveBeenCalled();
    expect(gemini.generateJson).not.toHaveBeenCalled();
  });

  it('порожня відповідь Gemini — помилка, а не порожня картка', async () => {
    const { service } = setup([]);
    await expect(
      service.autofill('a@b.c', {
        word: 'run',
        sources: {
          translation: 'gemini',
          definition: 'manual',
          definitionTranslation: 'manual',
        },
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  describe('Gemini не відповів, а словник — так', () => {
    const dictionaryPlusGemini = {
      word: 'run',
      sources: {
        translation: 'gemini' as const,
        definition: 'dictionary' as const,
        definitionTranslation: 'gemini' as const,
      },
      count: 2,
    };

    it('денний ліміт: визначення зі словника лишаються, є попередження', async () => {
      const { service, gemini } = setup();
      gemini.generateJson.mockRejectedValue(
        new GeminiRateLimitError(3_600_000, true),
      );
      const r = await service.autofill('a@b.c', dictionaryPlusGemini);
      expect(r.model).toBeNull();
      expect(r.warning).toBe(
        'Ліміт Gemini на сьогодні вичерпано. Визначення взято зі словника, переклади впиши вручну.',
      );
      expect(r.meanings).toEqual([
        {
          definition: 'dict one',
          translation: null,
          definitionTranslation: null,
        },
        {
          definition: 'dict two',
          translation: null,
          definitionTranslation: null,
        },
      ]);
    });

    it('хвилинний ліміт і збій Gemini — теж часткове заповнення', async () => {
      const { service, gemini } = setup();
      gemini.generateJson.mockRejectedValue(
        new GeminiRateLimitError(30_000, false),
      );
      const minute = await service.autofill('a@b.c', dictionaryPlusGemini);
      expect(minute.warning).toContain('Хвилинний ліміт Gemini вичерпано');
      expect(minute.meanings).toHaveLength(2);

      gemini.generateJson.mockRejectedValue(
        new GeminiUnavailableError('Gemini тимчасово не відповідає'),
      );
      const down = await service.autofill('a@b.c', dictionaryPlusGemini);
      expect(down.warning).toContain('Gemini зараз не відповідає');
      expect(down.meanings[0].definition).toBe('dict one');
    });

    it('ручний переклад при частковому заповненні не губиться', async () => {
      const { service, gemini } = setup();
      gemini.generateJson.mockRejectedValue(
        new GeminiRateLimitError(3_600_000, true),
      );
      const r = await service.autofill('a@b.c', {
        word: 'run',
        sources: {
          translation: 'manual',
          definition: 'dictionary',
          definitionTranslation: 'gemini',
        },
        meanings: [{ translation: 'бігти' }],
      });
      expect(r.meanings).toEqual([
        {
          definition: 'dict one',
          translation: 'бігти',
          definitionTranslation: null,
        },
      ]);
      expect(r.warning).toBeDefined();
    });

    it('без словника ліміт лишається помилкою', async () => {
      const { service, gemini } = setup();
      const limit = new GeminiRateLimitError(3_600_000, true);
      gemini.generateJson.mockRejectedValue(limit);
      await expect(
        service.autofill('a@b.c', {
          word: 'run',
          sources: {
            translation: 'gemini',
            definition: 'gemini',
            definitionTranslation: 'gemini',
          },
        }),
      ).rejects.toBe(limit);
      // Визначення вписане руками — словник нічого не дав, отже теж помилка.
      await expect(
        service.autofill('a@b.c', {
          word: 'run',
          sources: {
            translation: 'gemini',
            definition: 'manual',
            definitionTranslation: 'manual',
          },
          meanings: [{ definition: 'to move fast' }],
        }),
      ).rejects.toBe(limit);
    });

    it('інші помилки Gemini не ховаємо навіть зі словником', async () => {
      const { service, gemini } = setup();
      gemini.generateJson.mockRejectedValue(new ForbiddenException('ні'));
      await expect(
        service.autofill('a@b.c', dictionaryPlusGemini),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});

describe('parseImport', () => {
  it('приймає { cards: [...] } і голий масив', () => {
    expect(parseImport({ cards: [{ word: 'a' }] })?.cards).toHaveLength(1);
    expect(parseImport([{ word: 'a' }])?.cards).toHaveLength(1);
    expect(parseImport({ words: [] })).toBeNull();
    expect(parseImport('x')).toBeNull();
  });

  it("обов'язкове лише слово; коротка форма дає одне значення", () => {
    const res = parseImport([
      { word: '  give   up ', translation: 'здаватися', tags: ['Phrasal', 5] },
      { word: 'eerie' },
    ])!;
    expect(res.cards[0]).toMatchObject({
      word: 'give up',
      tags: ['phrasal'],
      meanings: [{ position: 0, translation: 'здаватися', definition: null }],
    });
    expect(res.cards[1].meanings).toEqual([]);
  });

  it('рахує рядки без слова й повтори', () => {
    const res = parseImport([
      { word: 'a' },
      { word: 'A' },
      { word: '' },
      { translation: 'без слова' },
      42,
    ])!;
    expect(res.cards.map((c) => c.word)).toEqual(['a']);
    expect(res.repeated).toBe(1);
    expect(res.invalid).toBe(3);
  });

  it('бере прогрес, лише коли він правильний', () => {
    const [ok, bad] = parseImport([
      {
        word: 'a',
        box: 3,
        correct: 4,
        wrong: 1,
        dueAt: '2027-01-02T00:00:00Z',
      },
      { word: 'b', box: 9, correct: -1, dueAt: 'колись' },
    ])!.cards;
    expect(ok.progress).toMatchObject({ box: 3, correct: 4, wrong: 1 });
    expect(ok.progress.dueAt).toEqual(new Date('2027-01-02T00:00:00Z'));
    expect(bad.progress.box).toBeUndefined();
    expect(bad.progress.correct).toBeUndefined();
    expect(bad.progress.dueAt).toBeUndefined();
  });
});

describe('CardsService.importMany', () => {
  const make = (words: string[]) => {
    const created: any[] = [];
    const prisma: any = {
      card: {
        findMany: jest.fn().mockResolvedValue(words.map((word) => ({ word }))),
        create: jest.fn((args): unknown => {
          created.push(args.data);
          return args;
        }),
      },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    return { service: new CardsService(prisma), prisma, created };
  };

  it('додає лише нові слова й звітує про решту', async () => {
    const { service, created } = make(['Reluctant']);
    const res = await service.importMany('u1', {
      cards: [{ word: 'reluctant' }, { word: 'eerie', box: 2 }, { word: '' }],
    });
    expect(res).toEqual({ added: 1, existing: 1, repeated: 0, invalid: 1 });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ userId: 'u1', word: 'eerie', box: 2 });
  });

  it('відхиляє файл без списку слів', async () => {
    const { service, prisma } = make([]);
    await expect(service.importMany('u1', { foo: 1 })).rejects.toThrow(
      'список слів',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('транскрипція', () => {
  it('pickTranscription бере першу непорожню', () => {
    expect(
      pickTranscription([
        { phonetics: [{ text: '' }, {}] },
        { phonetic: ' /rʌn/ ', phonetics: [{ text: '/other/' }] },
      ]),
    ).toBe('/rʌn/');
    expect(pickTranscription([{}])).toBeNull();
  });

  it('normalizeCard зберігає транскрипцію, порожню зводить до null', () => {
    expect(
      normalizeCard({ word: 'run', transcription: ' /rʌn/ ' }).transcription,
    ).toBe('/rʌn/');
    expect(
      normalizeCard({ word: 'run', transcription: ' ' }).transcription,
    ).toBeNull();
    expect(normalizeCard({ word: 'run' }).transcription).toBeNull();
  });

  it('імпорт бере транскрипцію з файлу', () => {
    const [c] = parseImport([{ word: 'run', transcription: '/rʌn/' }])!.cards;
    expect(c.transcription).toBe('/rʌn/');
  });
});
