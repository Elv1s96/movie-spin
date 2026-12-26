// Картки для вивчення англійської: типи й логіка гри (вибір наступного слова,
// перевірка відповіді). Без Vue і мережі — щоб покрити тестами.

export interface CardMeaning {
  id: string
  /** Визначення англійською. */
  definition: string | null
  /** Переклад слова українською. */
  translation: string | null
  /** Переклад визначення українською. */
  definitionTranslation: string | null
}

export interface Card {
  id: string
  word: string
  /** Транскрипція, як її вписали: «/rɪˈlʌktənt/». */
  transcription: string | null
  tags: string[]
  /** Коробка Лейтнера: 0 — нове або помилився, 5 — вивчене. */
  box: number
  dueAt: string
  correct: number
  wrong: number
  lastReviewedAt: string | null
  createdAt: string
  meanings: CardMeaning[]
}

/**
 * Режими гри:
 * - word — лише слово; full — слово з описом (обидва просто гортаються);
 * - definition — показано визначення, треба вписати слово;
 * - translation — показано український переклад, треба вписати слово;
 * - mixed — щоразу випадково визначення або переклад, треба вписати слово.
 */
export type GameMode = 'word' | 'full' | 'definition' | 'translation' | 'mixed'

export const TYPING_MODES: GameMode[] = ['definition', 'translation', 'mixed']
/** З чого вибирає змішаний режим. */
const MIXED: GameMode[] = ['definition', 'translation']
export const MAX_BOX = 5
/** З цієї коробки слово вважаємо вивченим. */
export const LEARNED_BOX = 4

export interface Pick {
  card: Card
  /** Індекс значення, яке показуємо як підказку (для режимів із вводом). */
  meaningIndex: number
  /** Що саме питаємо цього разу: у змішаному режимі — визначення або переклад, інакше сам режим. */
  ask: GameMode
  /** Чи настав строк повторення: лише тоді правильна відповідь рухає прогрес. */
  due: boolean
}

/** Текст-підказка значення в цьому режимі або null, якщо його немає. */
export function promptText(meaning: CardMeaning, mode: GameMode): string | null {
  if (mode === 'definition') return meaning.definition
  if (mode === 'translation') return meaning.translation
  return null
}

/** Індекси значень картки, якими можна грати в цьому режимі. */
export function playableMeanings(card: Card, mode: GameMode): number[] {
  if (!TYPING_MODES.includes(mode)) return card.meanings.map((_, i) => i)
  if (mode === 'mixed') return card.meanings.flatMap((m, i) => (MIXED.some((k) => promptText(m, k)) ? [i] : []))
  return card.meanings.flatMap((m, i) => (promptText(m, mode) ? [i] : []))
}

export function isPlayable(card: Card, mode: GameMode): boolean {
  return !TYPING_MODES.includes(mode) || playableMeanings(card, mode).length > 0
}

export function isDue(card: Card, now: Date): boolean {
  return new Date(card.dueAt).getTime() <= now.getTime()
}

/**
 * Наступне слово. У режимах із вводом спершу йдуть слова, яким настав строк;
 * коли таких немає — будь-які (практика поза розкладом). Серед кандидатів
 * слова з нижчих коробок (де помилявся) випадають частіше.
 */
export function pickNext(
  cards: Card[],
  mode: GameMode,
  now: Date,
  lastId: string | null = null,
  rnd: () => number = Math.random,
): Pick | null {
  const playable = cards.filter((c) => isPlayable(c, mode))
  if (!playable.length) return null
  // Те саме слово двічі поспіль не показуємо, якщо є з чого вибрати.
  const others = playable.filter((c) => c.id !== lastId)
  let pool = others.length ? others : playable
  if (TYPING_MODES.includes(mode)) {
    const due = pool.filter((c) => isDue(c, now))
    if (due.length) pool = due
  }
  const weights = pool.map((c) => 1 / (Math.max(0, c.box) + 1))
  const total = weights.reduce((a, b) => a + b, 0)
  let roll = rnd() * total
  let card = pool[pool.length - 1]
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i]
    if (roll < 0) {
      card = pool[i]
      break
    }
  }
  let ask = mode
  if (mode === 'mixed') {
    const kinds = MIXED.filter((k) => playableMeanings(card, k).length > 0)
    ask = kinds[Math.floor(rnd() * kinds.length) % kinds.length]
  }
  const options = playableMeanings(card, ask)
  const meaningIndex = options.length ? options[Math.floor(rnd() * options.length) % options.length] : 0
  return { card, meaningIndex, ask, due: isDue(card, now) }
}

/** Зводить відповідь до порівнюваного вигляду: регістр, пробіли, апострофи, «to»/артиклі. */
export function normalizeAnswer(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’`ʼ]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(to|a|an|the) (?=\S)/, '')
}

/**
 * Чи правильна відповідь. Приймаємо й слово іншої картки з точно такою самою
 * підказкою (синоніми з однаковим перекладом) — відрізнити їх неможливо.
 */
export function checkAnswer(answer: string, pick: Pick, mode: GameMode, cards: Card[]): boolean {
  const given = normalizeAnswer(answer)
  if (!given) return false
  if (given === normalizeAnswer(pick.card.word)) return true
  const prompt = promptText(pick.card.meanings[pick.meaningIndex], mode)
  if (!prompt) return false
  const key = prompt.trim().toLowerCase()
  return cards.some(
    (c) =>
      normalizeAnswer(c.word) === given &&
      c.meanings.some((m) => (promptText(m, mode) ?? '').trim().toLowerCase() === key),
  )
}

export interface TextPart {
  text: string
  /** Пропуск на місці схованого слова; text тоді — те, що сховано. */
  masked: boolean
}

/**
 * Ділить визначення на частини «текст / пропуск»: саме слово (і його форми)
 * стає пропуском, щоб воно не було підказкою. Сусідні пропуски зливаються.
 */
export function maskParts(text: string, word: string): TextPart[] {
  const stems = word
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 2)
    .flatMap((part) => {
      // Основи для форм слова: «try» → «tries/tried», «make» → «making».
      const out = [part]
      if (/y$/i.test(part)) out.push(part.slice(0, -1) + 'i')
      if (/e$/i.test(part) && part.length > 3) out.push(part.slice(0, -1))
      return out
    })
  if (!stems.length) return text ? [{ text, masked: false }] : []
  const escaped = stems.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const re = new RegExp(`\\b(?:${escaped})[a-z]*`, 'gi')
  const parts: TextPart[] = []
  let at = 0
  for (const m of text.matchAll(re)) {
    const between = text.slice(at, m.index)
    const last = parts[parts.length - 1]
    if (last?.masked && !between.trim()) {
      last.text += between + m[0]
    } else {
      if (between) parts.push({ text: between, masked: false })
      parts.push({ text: m[0], masked: true })
    }
    at = m.index + m[0].length
  }
  if (at < text.length) parts.push({ text: text.slice(at), masked: false })
  return parts
}

/** Файл експорту: його ж приймає імпорт (приклад — public/cards.example.json). */
export function exportCards(cards: Card[], now: Date) {
  return {
    version: 1,
    exportedAt: now.toISOString(),
    cards: cards.map((c) => ({
      word: c.word,
      transcription: c.transcription,
      tags: c.tags,
      meanings: c.meanings.map((m) => ({
        translation: m.translation,
        definition: m.definition,
        definitionTranslation: m.definitionTranslation,
      })),
      box: c.box,
      dueAt: c.dueAt,
      correct: c.correct,
      wrong: c.wrong,
      lastReviewedAt: c.lastReviewedAt,
    })),
  }
}

export interface CardStats {
  total: number
  learned: number
  due: number
}

export function cardStats(cards: Card[], now: Date): CardStats {
  return {
    total: cards.length,
    learned: cards.filter((c) => c.box >= LEARNED_BOX).length,
    due: cards.filter((c) => isDue(c, now)).length,
  }
}
