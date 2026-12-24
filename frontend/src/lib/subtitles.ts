// Розбір і збирання файлів субтитрів у браузері. Таймкоди й нумерація до моделі
// не потрапляють узагалі: перекладається лише текст реплік, а «скелет» файлу
// лишається тут і повертається на місце без змін.

export type Encoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1250' | 'windows-1251' | 'windows-1252'

export const ENCODINGS: { value: Encoding; label: string }[] = [
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'windows-1250', label: 'Windows-1250 (польська, чеська)' },
  { value: 'windows-1251', label: 'Windows-1251 (кирилиця)' },
  { value: 'windows-1252', label: 'Windows-1252 (західна)' },
  { value: 'utf-16le', label: 'UTF-16 LE' },
  { value: 'utf-16be', label: 'UTF-16 BE' },
]

/** Вгадує кодування: BOM → коректний UTF-8 → однобайтова за часткою «високих» байтів. */
export function detectEncoding(bytes: Uint8Array): Encoding {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return 'utf-8'
  } catch {
    // не UTF-8 — старий однобайтовий файл
  }
  // У кириличному тексті майже кожна літера — байт ≥ 0xC0; у польському чи
  // західному таких одиниці серед латинки.
  let high = 0
  let letters = 0
  for (const b of bytes) {
    if (b >= 0xc0) { high++; letters++ }
    else if ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a)) letters++
  }
  return letters && high / letters > 0.4 ? 'windows-1251' : 'windows-1250'
}

export function decodeBytes(bytes: Uint8Array, encoding: Encoding): string {
  // TextDecoder сам знімає BOM для utf-8/utf-16.
  return new TextDecoder(encoding).decode(bytes)
}

/** Одна одиниця перекладу: репліка SRT або рядок звичайного тексту. */
export interface Cue {
  /** Порядковий номер у файлі з нуля — він же id у запиті до моделі. */
  id: number
  /** Рядки перед текстом: номер репліки й таймкод (порожньо для простого тексту). */
  head: string[]
  /** Оригінальний текст репліки; може містити переноси рядків. */
  text: string
}

export interface ParsedSubtitles {
  kind: 'srt' | 'plain'
  cues: Cue[]
  /** Скільки реплік справді мають текст (решту не перекладаємо). */
  translatable: number
  /** Для простого тексту: вихідні рядки, щоб зберегти порожні проміжки. */
  plainLines?: string[]
  /** Для простого тексту: індекс рядка у plainLines для кожної репліки. */
  plainIndex?: number[]
}

const TIME_LINE = /\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}/

/**
 * SRT (у т.ч. з розширенням .txt) розбирається на репліки за рядками таймкодів.
 * Якщо таймкодів немає — це простий текст: кожен непорожній рядок перекладається
 * окремо.
 */
export function parseSubtitles(raw: string): ParsedSubtitles {
  const lines = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')

  if (!lines.some((l) => TIME_LINE.test(l))) {
    const cues: Cue[] = []
    const plainIndex: number[] = []
    lines.forEach((line, i) => {
      if (!line.trim()) return
      plainIndex.push(i)
      cues.push({ id: cues.length, head: [], text: line })
    })
    return { kind: 'plain', cues, translatable: cues.length, plainLines: lines, plainIndex }
  }

  const cues: Cue[] = []
  let i = 0
  // Усе до першого таймкоду (крім номера репліки прямо над ним) відкидаємо.
  while (i < lines.length) {
    if (!TIME_LINE.test(lines[i])) { i++; continue }

    const head: string[] = []
    const prev = lines[i - 1]
    if (i > 0 && /^\s*\d+\s*$/.test(prev)) head.push(prev.trim())
    head.push(lines[i].trim())
    i++

    // Текст — до наступного таймкоду. Номер наступної репліки (рядок із числа
    // прямо над її таймкодом) і порожні рядки в кінці до тексту не належать.
    const body: string[] = []
    while (i < lines.length && !TIME_LINE.test(lines[i])) {
      body.push(lines[i])
      i++
    }
    if (i < lines.length && body.length && /^\s*\d+\s*$/.test(body[body.length - 1])) {
      body.pop()
    }
    while (body.length && !body[body.length - 1].trim()) body.pop()
    while (body.length && !body[0].trim()) body.shift()

    cues.push({ id: cues.length, head, text: body.join('\n') })
  }

  return { kind: 'srt', cues, translatable: cues.filter((c) => c.text.trim()).length }
}

/** Порожній рядок усередині репліки розірвав би SRT на дві — прибираємо. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim())
    .join('\n')
}

/**
 * Збирає файл назад. translations — переклад за id репліки; якщо перекладу
 * немає, лишається оригінал (щоб файл не втратив репліку).
 */
export function buildSubtitles(parsed: ParsedSubtitles, translations: Map<number, string>): string {
  if (parsed.kind === 'plain') {
    const out = [...(parsed.plainLines ?? [])]
    parsed.cues.forEach((cue, n) => {
      const t = translations.get(cue.id)
      if (t !== undefined) out[parsed.plainIndex![n]] = tidy(t).replace(/\n/g, ' ')
    })
    return out.join('\n')
  }

  const blocks = parsed.cues.map((cue) => {
    const t = translations.get(cue.id)
    const text = tidy(t !== undefined && t.trim() ? t : cue.text)
    return [...cue.head, ...(text ? [text] : [])].join('\n')
  })
  return blocks.join('\n\n') + '\n'
}

/** «Show.S01E02.pl.srt» → «Show.S01E02.pl.uk.srt». */
export function translatedFileName(name: string): string {
  const m = /^(.*)\.([^.]+)$/.exec(name)
  return m ? `${m[1]}.uk.${m[2]}` : `${name}.uk.srt`
}
