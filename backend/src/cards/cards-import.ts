import {
  MAX_MEANINGS,
  MAX_TEXT_LENGTH,
  MAX_TRANSCRIPTION_LENGTH,
} from './dto/cards.dto';
import { MAX_BOX } from './cards-review';
import { normalizeCard } from './cards.service';

/** Скільки слів приймаємо одним файлом. */
export const MAX_IMPORT_CARDS = 5000;

export interface ImportCard {
  word: string;
  transcription: string | null;
  tags: string[];
  meanings: {
    position: number;
    definition: string | null;
    translation: string | null;
    definitionTranslation: string | null;
  }[];
  /** Прогрес повторення — лише якщо він був у файлі (тобто це наш експорт). */
  progress: {
    box?: number;
    dueAt?: Date;
    correct?: number;
    wrong?: number;
    lastReviewedAt?: Date;
  };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const text = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' ? v.trim().slice(0, max) : undefined;

const count = (v: unknown, max: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max
    ? v
    : undefined;

const date = (v: unknown): Date | undefined => {
  if (typeof v !== 'string') return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

const meaning = (v: Record<string, unknown>) => ({
  definition: text(v.definition, MAX_TEXT_LENGTH),
  translation: text(v.translation, 200),
  definitionTranslation: text(v.definitionTranslation, MAX_TEXT_LENGTH),
});

/**
 * Розбирає файл імпорту. Приймає `{ "cards": [...] }` або просто масив.
 * Обов'язкове лише `word`; решта полів необов'язкова, зайві ігноруються.
 * Одне значення можна записати коротко — полями `translation`, `definition`,
 * `definitionTranslation` прямо в слові, без масиву `meanings`.
 * Рядки без слова рахуємо в `invalid`, повтори слова у файлі — у `repeated`.
 */
export function parseImport(raw: unknown): {
  cards: ImportCard[];
  invalid: number;
  repeated: number;
} | null {
  const list = Array.isArray(raw) ? raw : isObject(raw) ? raw.cards : null;
  if (!Array.isArray(list)) return null;

  const cards: ImportCard[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  let repeated = 0;

  for (const item of list) {
    const word = isObject(item) ? text(item.word, 100) : undefined;
    if (!isObject(item) || !word) {
      invalid++;
      continue;
    }
    const meanings = Array.isArray(item.meanings)
      ? item.meanings.filter(isObject).slice(0, MAX_MEANINGS).map(meaning)
      : [meaning(item)];
    const tags = Array.isArray(item.tags)
      ? item.tags
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim().slice(0, 30))
          .slice(0, 10)
      : [];
    const card = normalizeCard({
      word,
      transcription: text(item.transcription, MAX_TRANSCRIPTION_LENGTH),
      tags,
      meanings,
    });
    if (!card.word) {
      invalid++;
      continue;
    }
    const key = card.word.toLowerCase();
    if (seen.has(key)) {
      repeated++;
      continue;
    }
    seen.add(key);
    cards.push({
      ...card,
      progress: {
        box: count(item.box, MAX_BOX),
        dueAt: date(item.dueAt),
        correct: count(item.correct, 1_000_000),
        wrong: count(item.wrong, 1_000_000),
        lastReviewedAt: date(item.lastReviewedAt),
      },
    });
  }
  return { cards, invalid, repeated };
}
