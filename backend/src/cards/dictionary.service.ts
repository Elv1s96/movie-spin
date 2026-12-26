import {
  BadGatewayException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import axios from 'axios';

const API_BASE = 'https://api.dictionaryapi.dev/api/v2/entries/en';
const REQUEST_TIMEOUT_MS = 10_000;

interface DictionaryEntry {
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
  /** До `count` визначень слова, найуживаніші спершу. */
  async definitions(word: string, count: number): Promise<string[]> {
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
    const picked = pickDefinitions(res.data, count);
    if (!picked.length) {
      throw new NotFoundException(`У словнику немає визначень для «${word}»`);
    }
    return picked;
  }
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
