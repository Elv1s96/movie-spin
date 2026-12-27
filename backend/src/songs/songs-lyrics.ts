// Розбір тексту пісні з JSON-файлу й перевірка меж підсвічених слів.
// Без Nest і БД — щоб покрити тестами.

export const MAX_LINES = 600;
export const MAX_LINE_LENGTH = 500;

export interface SongLine {
  original: string;
  translation: string;
}

export interface MarkRange {
  line: number;
  start: number;
  end: number;
}

/** Куплет: зріз списку рядків пісні з назвою і, якщо вказано, виконавцями. */
export interface SongSection {
  title: string;
  performers: string[];
  start: number;
  count: number;
}

export interface Lyrics {
  lines: SongLine[];
  /** null — файл без поділу на куплети. */
  sections: SongSection[] | null;
}

const MAX_NAME_LENGTH = 100;
const MAX_PERFORMERS = 10;

const text = (v: unknown): string | null =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : null;

function parseLine(item: unknown): SongLine | null {
  if (!item || typeof item !== 'object') return null;
  const { original, translation } = item as Record<string, unknown>;
  const o = text(original ?? '');
  const t = text(translation ?? '');
  if (o === null || t === null) return null;
  if (o.length > MAX_LINE_LENGTH || t.length > MAX_LINE_LENGTH) return null;
  return { original: o, translation: t };
}

/**
 * Суцільний список рядків: [{ "original": "…", "translation": "…" }].
 * Рядок без оригіналу лишається порожнім проміжком між куплетами.
 */
function parseFlat(raw: unknown[]): SongLine[] | null {
  const lines: SongLine[] = [];
  for (const item of raw) {
    const line = parseLine(item);
    if (!line) return null;
    lines.push(line);
  }
  // Порожні рядки на початку й у кінці, а також кілька поспіль — зайві.
  const out: SongLine[] = [];
  for (const l of lines) {
    const empty = !l.original && !l.translation;
    const prevEmpty = !out.length || !out[out.length - 1].original;
    if (empty && prevEmpty) continue;
    out.push(l);
  }
  while (out.length && !out[out.length - 1].original) {
    if (out[out.length - 1].translation) break;
    out.pop();
  }
  return out.some((l) => l.original) ? out : null;
}

/**
 * Список куплетів: [{ "section": "Chorus", "performers": ["…"], "lines": [...] }].
 * Назва куплету обов'язкова, виконавці — ні. Рядки без оригіналу відкидаємо:
 * куплети вже розділені.
 */
function parseSections(raw: unknown[]): Lyrics | null {
  const lines: SongLine[] = [];
  const sections: SongSection[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const {
      section,
      performers,
      lines: inner,
    } = item as Record<string, unknown>;
    const title = text(section);
    if (!title || title.length > MAX_NAME_LENGTH) return null;
    if (!Array.isArray(inner)) return null;
    const names: string[] = [];
    if (performers !== undefined && performers !== null) {
      if (!Array.isArray(performers)) return null;
      if (performers.length > MAX_PERFORMERS) return null;
      for (const p of performers) {
        const name = text(p);
        if (name === null || name.length > MAX_NAME_LENGTH) return null;
        if (name) names.push(name);
      }
    }
    const start = lines.length;
    for (const entry of inner) {
      const line = parseLine(entry);
      if (!line) return null;
      if (line.original) lines.push(line);
    }
    const count = lines.length - start;
    if (count) sections.push({ title, performers: names, start, count });
  }
  return lines.length ? { lines, sections } : null;
}

/**
 * Вміст файлу з текстом пісні: суцільний список рядків або список куплетів.
 * Переклад необов'язковий. Повертає null, якщо формат не той.
 */
export function parseLyrics(raw: unknown): Lyrics | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const sectioned = raw.some(
    (item) => !!item && typeof item === 'object' && 'lines' in item,
  );
  if (sectioned) return parseSections(raw);
  const lines = parseFlat(raw);
  return lines ? { lines, sections: null } : null;
}

/** Тег, яким позначаються картки зі слів пісні: назва в нижньому регістрі. */
export function songTag(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase().slice(0, 30).trim();
}

/** Чи лежить підсвічення в межах рядка й не починається/закінчується пробілом. */
export function validRange(lines: SongLine[], m: MarkRange): boolean {
  const line = lines[m.line]?.original;
  if (line === undefined) return false;
  if (!(m.start >= 0 && m.start < m.end && m.end <= line.length)) return false;
  const piece = line.slice(m.start, m.end);
  return piece.trim() === piece;
}

export function overlaps(a: MarkRange, b: MarkRange): boolean {
  return a.line === b.line && a.start < b.end && b.start < a.end;
}
