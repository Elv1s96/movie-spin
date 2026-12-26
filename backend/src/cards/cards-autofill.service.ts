import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  GeminiRateLimitError,
  GeminiService,
  GeminiUnavailableError,
} from '../gemini/gemini.service';
import { DictionaryService } from './dictionary.service';
import { AutofillDto } from './dto/cards.dto';

export interface Meaning {
  definition: string | null;
  translation: string | null;
  definitionTranslation: string | null;
}

export interface AutofillResult {
  meanings: Meaning[];
  /** Транскрипція зі словника; null — не знайшлася або вже була вписана. */
  transcription: string | null;
  /** Модель Gemini, що відповіла; null — обійшлися без Gemini. */
  model: string | null;
  /**
   * Заповнено лише частково: визначення зі словника є, а Gemini не відповів
   * (ліміт чи збій). Текст для людини — що сталося і що дописати вручну.
   */
  warning?: string;
}

/** Що сказати людині, коли словник спрацював, а Gemini — ні. */
function partialWarning(e: GeminiRateLimitError | GeminiUnavailableError) {
  const rest = 'Визначення взято зі словника, переклади впиши вручну.';
  if (e instanceof GeminiUnavailableError) {
    return `Gemini зараз не відповідає. ${rest}`;
  }
  return e.daily
    ? `Ліміт Gemini на сьогодні вичерпано. ${rest}`
    : `Хвилинний ліміт Gemini вичерпано. ${rest}`;
}

const RESPONSE_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      id: { type: 'integer' },
      definition: { type: 'string' },
      translation: { type: 'string' },
      definitionTranslation: { type: 'string' },
    },
    required: ['id', 'definition', 'translation', 'definitionTranslation'],
  },
};

interface Tasks {
  writeDefinition: boolean;
  translateWord: boolean;
  translateDefinition: boolean;
}

function systemPrompt(tasks: Tasks): string {
  const rules = [
    'You help a Ukrainian speaker build English vocabulary flashcards.',
    'Input is JSON: {"word": "...", "meanings": [{"id": number, "definition": string | null}]}.',
    'Return ONLY a JSON array with one object per input meaning, keeping the same ids: {"id", "definition", "translation", "definitionTranslation"}.',
    '',
  ];
  rules.push(
    tasks.writeDefinition
      ? '- "definition": write an English definition in the style of a learner\'s dictionary (like Cambridge Learner\'s Dictionary): one sentence, simple words, at most 25 words. Do NOT use the word itself or its derivatives inside the definition. Each meaning must be a different sense of the word, most common senses first. If the word has fewer distinct senses than meanings requested, return fewer objects.'
      : '- "definition": return the input definition unchanged ("" if it was null). Do not write new definitions.',
  );
  rules.push(
    tasks.translateWord
      ? '- "translation": the Ukrainian translation of the word in the sense of this meaning\'s definition (the most common sense if there is no definition): 1–3 most natural equivalents, comma-separated, lowercase, no explanations or brackets.'
      : '- "translation": return "".',
  );
  rules.push(
    tasks.translateDefinition
      ? '- "definitionTranslation": a natural Ukrainian translation of this meaning\'s definition (not word-for-word); "" if there is no definition.'
      : '- "definitionTranslation": return "".',
  );
  return rules.join('\n');
}

const clean = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s : null;
};

/**
 * Автозаповнення картки: визначення зі словника або від Gemini, переклади —
 * від Gemini. Скільки б полів не просили, до Gemini йде щонайбільше один запит.
 */
@Injectable()
export class CardsAutofillService {
  constructor(
    private readonly gemini: GeminiService,
    private readonly dictionary: DictionaryService,
  ) {}

  /** Значення — як налаштовано; транскрипцію, якщо її ще немає, бере словник. */
  async autofill(email: string, dto: AutofillDto): Promise<AutofillResult> {
    const word = dto.word.trim().replace(/\s+/g, ' ');
    const [filled, transcription] = await Promise.all([
      this.fillMeanings(email, word, dto),
      dto.transcription?.trim()
        ? Promise.resolve(null)
        : this.dictionary.transcription(word),
    ]);
    return { ...filled, transcription };
  }

  private async fillMeanings(
    email: string,
    word: string,
    dto: AutofillDto,
  ): Promise<Omit<AutofillResult, 'transcription'>> {
    const { sources } = dto;
    const count = dto.count ?? 1;
    const tasks: Tasks = {
      writeDefinition: sources.definition === 'gemini',
      translateWord: sources.translation === 'gemini',
      translateDefinition: sources.definitionTranslation === 'gemini',
    };
    const needsGemini =
      tasks.writeDefinition || tasks.translateWord || tasks.translateDefinition;
    // Перевіряємо доступ до того, як іти в словник, — щоб не робити зайвого.
    if (needsGemini && !this.gemini.isAllowed(email)) {
      throw new ForbiddenException(
        'Автозаповнення через Gemini недоступне для цього акаунта',
      );
    }

    const draft: Meaning[] = (dto.meanings ?? []).map((m) => ({
      definition: clean(m.definition),
      translation: clean(m.translation),
      definitionTranslation: clean(m.definitionTranslation),
    }));

    // Основа: які значення будуть у картці та що в них уже відомо.
    let base: Meaning[];
    if (sources.definition === 'manual') {
      base = draft.filter(
        (m) => m.definition || m.translation || m.definitionTranslation,
      );
      if (!base.length) {
        base = [
          { definition: null, translation: null, definitionTranslation: null },
        ];
      }
    } else {
      const definitions =
        sources.definition === 'dictionary'
          ? await this.dictionary.definitions(word, count)
          : Array.from({ length: count }, () => null);
      // Ручні поля лишаємо за позицією; переклад старого визначення — ні,
      // бо визначення щойно змінилось.
      base = definitions.map((definition, i) => ({
        definition,
        translation:
          sources.translation === 'manual'
            ? (draft[i]?.translation ?? null)
            : null,
        definitionTranslation: null,
      }));
    }

    if (!needsGemini) return { meanings: base, model: null };

    let raw: unknown;
    try {
      raw = await this.gemini.generateJson(
        systemPrompt(tasks),
        JSON.stringify({
          word,
          meanings: base.map((m, id) => ({ id, definition: m.definition })),
        }),
        RESPONSE_SCHEMA,
      );
    } catch (e) {
      // Словник уже відповів — не губимо його визначення через ліміт чи збій
      // Gemini: віддаємо те, що є, з поясненням. Коли ж усе мало прийти від
      // Gemini, показати нічого — помилка лишається помилкою.
      const fromDictionary =
        sources.definition === 'dictionary' && base.some((m) => m.definition);
      if (
        fromDictionary &&
        (e instanceof GeminiRateLimitError ||
          e instanceof GeminiUnavailableError)
      ) {
        return { meanings: base, model: null, warning: partialWarning(e) };
      }
      throw e;
    }
    const byId = new Map<number, Record<string, unknown>>();
    if (Array.isArray(raw)) {
      for (const item of raw as Record<string, unknown>[]) {
        const id = Number(item?.id);
        if (Number.isInteger(id) && !byId.has(id)) byId.set(id, item);
      }
    }

    const meanings: Meaning[] = [];
    base.forEach((m, id) => {
      const r = byId.get(id);
      if (!r) {
        // Gemini може повернути менше значень, ніж просили (у слова їх
        // стільки немає) — порожню позицію тоді не лишаємо.
        if (!tasks.writeDefinition || m.translation) meanings.push(m);
        return;
      }
      meanings.push({
        definition: tasks.writeDefinition ? clean(r.definition) : m.definition,
        translation: tasks.translateWord ? clean(r.translation) : m.translation,
        definitionTranslation: tasks.translateDefinition
          ? clean(r.definitionTranslation)
          : m.definitionTranslation,
      });
    });

    const useful = meanings.some(
      (m) =>
        (tasks.writeDefinition && m.definition) ||
        (tasks.translateWord && m.translation) ||
        (tasks.translateDefinition && m.definitionTranslation),
    );
    if (!byId.size || !useful) {
      throw new BadGatewayException(
        'Gemini не повернув даних для цього слова — спробуй ще раз',
      );
    }
    return { meanings, model: this.gemini.lastModel };
  }
}
