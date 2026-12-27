// Пісні: типи й робота з текстом — розбиття рядка на слова й підсвічення,
// вибір слова чи фрази, пошук слів, які вже є в картках.
// Без Vue і мережі — щоб покрити тестами.
import type { Card } from './cards'

export interface SongLine {
  original: string
  translation: string
}

/** Підсвічене місце рядка, прив'язане до картки; end — не включно. */
export interface SongMark {
  id: string
  line: number
  start: number
  end: number
  cardId: string
}

/** Куплет: зріз списку рядків із назвою і, якщо вказано, виконавцями. */
export interface SongSection {
  title: string
  performers: string[]
  start: number
  count: number
}

export interface SongSummary {
  id: string
  title: string
  artist: string | null
  createdAt: string
  lineCount: number
  /** Скільки різних карток підсвічено в тексті. */
  wordCount: number
}

export interface Song {
  id: string
  title: string
  artist: string | null
  createdAt: string
  lines: SongLine[]
  /** null — пісню залито без поділу на куплети. */
  sections: SongSection[] | null
  marks: SongMark[]
  /** Картки, на які посилаються підсвічення. */
  cards: Card[]
}

export interface Range {
  line: number
  start: number
  end: number
}

/** Шматок рядка: підсвічення, слово (його можна вибрати) або решта — пробіли й розділові знаки. */
export interface Piece {
  kind: 'mark' | 'word' | 'text'
  text: string
  start: number
  end: number
  mark?: SongMark
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu
const isWordChar = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch)

/** Розбиває рядок на шматки; marks — підсвічення саме цього рядка. */
export function linePieces(original: string, marks: SongMark[]): Piece[] {
  const out: Piece[] = []
  const plain = (from: number, to: number) => {
    const chunk = original.slice(from, to)
    let at = 0
    for (const m of chunk.matchAll(WORD)) {
      const i = m.index
      if (i > at) out.push({ kind: 'text', text: chunk.slice(at, i), start: from + at, end: from + i })
      out.push({ kind: 'word', text: m[0], start: from + i, end: from + i + m[0].length })
      at = i + m[0].length
    }
    if (at < chunk.length) out.push({ kind: 'text', text: chunk.slice(at), start: from + at, end: to })
  }
  let at = 0
  for (const mark of [...marks].sort((a, b) => a.start - b.start)) {
    if (mark.start < at || mark.end > original.length) continue
    if (mark.start > at) plain(at, mark.start)
    out.push({ kind: 'mark', text: original.slice(mark.start, mark.end), start: mark.start, end: mark.end, mark })
    at = mark.end
  }
  if (at < original.length) plain(at, original.length)
  return out
}

const overlaps = (a: Range, b: Range) => a.line === b.line && a.start < b.end && b.start < a.end

/**
 * Клік по слову в режимі редагування. Перший клік вибирає слово; клік по
 * іншому слову того ж рядка розтягує вибір до фрази; клік по єдиному
 * вибраному слову знімає вибір. Фраза не може перетинати наявне підсвічення —
 * тоді вибір починається заново з нового слова.
 */
export function pickWord(current: Range | null, word: Range, marks: SongMark[]): Range | null {
  if (!current || current.line !== word.line) return word
  if (current.start === word.start && current.end === word.end) return null
  // Клік усередині фрази — лишаємо тільки це слово.
  if (word.start >= current.start && word.end <= current.end) return word
  const next = { line: word.line, start: Math.min(current.start, word.start), end: Math.max(current.end, word.end) }
  return marks.some((m) => overlaps(m, next)) ? word : next
}

const fold = (s: string) => s.toLowerCase().replace(/’/g, "'")

/**
 * Місця в тексті, де трапляються слова з карток і які ще не підсвічені.
 * Збіг точний (без урахування регістру) і по межах слів; довші слова й фрази
 * мають перевагу над коротшими.
 */
export function findSuggestions(lines: SongLine[], marks: SongMark[], cards: Pick<Card, 'id' | 'word'>[]): (Range & { cardId: string })[] {
  const taken: Range[] = [...marks]
  const found: (Range & { cardId: string })[] = []
  const sorted = [...cards].sort((a, b) => b.word.length - a.word.length)
  for (const card of sorted) {
    const needle = fold(card.word.trim())
    if (!needle) continue
    lines.forEach((l, line) => {
      const hay = fold(l.original)
      // Після toLowerCase довжина рядка могла змінитися (рідкісні літери) — такі рядки пропускаємо.
      if (hay.length !== l.original.length) return
      let from = 0
      for (;;) {
        const start = hay.indexOf(needle, from)
        if (start < 0) break
        const end = start + needle.length
        from = end
        if (isWordChar(hay[start - 1]) || isWordChar(hay[end])) continue
        const range = { line, start, end }
        if (taken.some((t) => overlaps(t, range))) continue
        taken.push(range)
        found.push({ ...range, cardId: card.id })
      }
    })
  }
  return found.sort((a, b) => a.line - b.line || a.start - b.start)
}

/**
 * Вміст файлу з текстом пісні → список куплетів (або рядків) для бекенду. Пробачає зайву
 * кому перед закриттям списку — так файл часто виходить після ручної правки.
 * Повертає null, якщо це не JSON зі списком.
 */
export function readLyricsFile(text: string): unknown[] | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    try {
      data = JSON.parse(text.replace(/,(\s*[\]}])/g, '$1'))
    } catch {
      return null
    }
  }
  if (Array.isArray(data)) return data
  const inner = (data as { lines?: unknown } | null)?.lines
  return Array.isArray(inner) ? inner : null
}

/** Скільки рядків тексту у файлі — суцільному чи поділеному на куплети. */
export function countFileLines(items: unknown[]): number {
  const has = (l: unknown) => !!(l as { original?: unknown } | null)?.original
  return items.reduce<number>((n, item) => {
    const inner = (item as { lines?: unknown } | null)?.lines
    return n + (Array.isArray(inner) ? inner.filter(has).length : has(item) ? 1 : 0)
  }, 0)
}

/** «1 рядок», «3 рядки», «12 рядків». */
export function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10
  const dd = n % 100
  if (d === 1 && dd !== 11) return `${n} ${one}`
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return `${n} ${few}`
  return `${n} ${many}`
}
