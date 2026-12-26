import {
  BadGatewayException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import axios from 'axios';

const API_BASE = 'https://api.dictionaryapi.dev/api/v2/entries/en';
const REQUEST_TIMEOUT_MS = 10_000;

interface DictionaryEntry {
  phonetic?: string;
  phonetics?: { text?: string }[];
  meanings?: {
    partOfSpeech?: string;
    definitions?: { definition?: string }[];
  }[];
}

/**
 * Визначення з Free Dictionary API (dictionaryapi.dev, дані Wiktionary):
 * безкоштовний, без ключа. Квоту Gemini не витрачає.
 */
@Injectable()
export class DictionaryService {
  /** Остання відповідь словника: визначення й транскрипція — один запит. */
  private last?: {
    word: string;
    at: number;
    entries: Promise<DictionaryEntry[]>;
  };

  private entries(word: string): Promise<DictionaryEntry[]> {
    const key = word.toLowerCase();
    if (this.last?.word === key && Date.now() - this.last.at < 60_000) {
      return this.last.entries;
    }
    const entries = this.fetch(word);
    this.last = { word: key, at: Date.now(), entries };
    // Невдалу відповідь не запам'ятовуємо.
    entries.catch(() => {
      if (this.last?.entries === entries) this.last = undefined;
    });
    return entries;
  }

  /** До `count` визначень слова, найуживаніші спершу. */
  async definitions(word: string, count: number): Promise<string[]> {
    const picked = pickDefinitions(await this.entries(word), count);
    if (!picked.length) {
      throw new NotFoundException(`У словнику немає визначень для «${word}»`);
    }
    return picked;
  }

  /** Транскрипція слова або null: без неї картка обійдеться, тож без помилок. */
  async transcription(word: string): Promise<string | null> {
    try {
      return pickTranscription(await this.entries(word));
    } catch {
      return null;
    }
  }

  private async fetch(word: string): Promise<DictionaryEntry[]> {
    const res = await axios
      .get<DictionaryEntry[]>(`${API_BASE}/${encodeURIComponent(word)}`, {
        timeout: REQUEST_TIMEOUT_MS,
        validateStatus: () => true,
      })
      .catch(() => {
        throw new BadGatewayException('Не вдалося зв’язатися зі словником');
      });
    if (res.status === 404) {
      throw new NotFoundException(
        `Слова «${word}» немає у словнику Free Dictionary`,
      );
    }
    if (res.status !== 200 || !Array.isArray(res.data)) {
      throw new BadGatewayException(
        `Словник відповів помилкою (${res.status})`,
      );
    }
    return res.data;
  }
}

/** Перша транскрипція з відповіді словника: «/rɪˈlʌktənt/». */
export function pickTranscription(entries: DictionaryEntry[]): string | null {
  for (const entry of entries) {
    const all = [
      entry?.phonetic,
      ...(entry?.phonetics ?? []).map((p) => p?.text),
    ];
    for (const t of all) {
      if (typeof t === 'string' && t.trim()) return t.trim().slice(0, 100);
    }
  }
  return null;
}

/**
 * Бере визначення по колу з кожної частини мови: спершу перше іменникове,
 * перше дієслівне…, потім другі — щоб кілька значень були справді різними.
 */
export function pickDefinitions(
  entries: DictionaryEntry[],
  count: number,
): string[] {
  const groups: string[][] = [];
  for (const entry of entries) {
    for (const meaning of entry?.meanings ?? []) {
      const defs = (meaning?.definitions ?? [])
        .map((d) =>
          typeof d?.definition === 'string' ? d.definition.trim() : '',
        )
        .filter(Boolean);
      if (defs.length) groups.push(defs);
    }
  }
  const out: string[] = [];
  for (let round = 0; out.length < count; round++) {
    let any = false;
    for (const group of groups) {
      if (round >= group.length) continue;
      any = true;
      if (!out.includes(group[round])) out.push(group[round]);
      if (out.length >= count) break;
    }
    if (!any) break;
  }
  return out;
}
