// Особиста табличка відвідувача. Живе лише в його localStorage, під ключем на
// дошку. Зберігаємо знімок текстів, а не id варіантів: якщо хтось видалить
// варіант зі спільного набору чи змінить розмір дошки, уже сформована картка
// лишається цілою і її можна дограти.

const KEY_PREFIX = 'spin_bingo_card:'

export interface BingoCard {
  v: 1
  size: number
  freeCenter: boolean
  /** Тексти клітинок рядками; null — вільна клітинка в центрі. */
  cells: (string | null)[]
  /** Закреслені індекси (вільна клітинка сюди не входить). */
  marked: number[]
  /** Лінії, банер яких уже закрили «Грати далі» (lineKey). */
  seenLines: string[]
  /** Налаштування дошки, для яких підказку «застаріла» сховали. */
  staleHiddenFor: string | null
}

/** Ключ комбінації налаштувань — для порівняння з тим, що сховано. */
export function settingsKey(size: number, freeCenter: boolean): string {
  return `${size}:${freeCenter ? 1 : 0}`
}

/** Індекс вільної клітинки або null. */
export function freeIndex(size: number, freeCenter: boolean): number | null {
  return freeCenter && size % 2 === 1 ? Math.floor((size * size) / 2) : null
}

function isCard(x: unknown): x is BingoCard {
  if (!x || typeof x !== 'object') return false
  const c = x as Partial<BingoCard>
  return (
    c.v === 1 &&
    typeof c.size === 'number' &&
    [3, 4, 5].includes(c.size) &&
    typeof c.freeCenter === 'boolean' &&
    Array.isArray(c.cells) &&
    c.cells.length === c.size * c.size &&
    c.cells.every((t) => t === null || typeof t === 'string') &&
    Array.isArray(c.marked) &&
    c.marked.every((i) => Number.isInteger(i) && i >= 0 && i < c.cells!.length)
  )
}

export function loadCard(token: string): BingoCard | null {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + token)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isCard(parsed)) return null
    return {
      ...parsed,
      seenLines: Array.isArray(parsed.seenLines) ? parsed.seenLines.filter((s) => typeof s === 'string') : [],
      staleHiddenFor: typeof parsed.staleHiddenFor === 'string' ? parsed.staleHiddenFor : null,
    }
  } catch {
    return null
  }
}

export function saveCard(token: string, card: BingoCard): void {
  try {
    localStorage.setItem(KEY_PREFIX + token, JSON.stringify(card))
  } catch {
    // Приватний режим чи переповнене сховище — гра працює, просто без збереження.
  }
}

/** Випадкове ціле в [0, max) — через crypto, якщо є. */
function randomInt(max: number): number {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const buf = new Uint32Array(1)
    crypto.getRandomValues(buf)
    return buf[0] % max
  }
  return Math.floor(Math.random() * max)
}

/**
 * Нова табличка: випадкові `size² − центр` варіантів у випадковому порядку.
 * Варіантів має бути не менше, ніж потрібно (перевіряє виклик).
 */
export function formCard(texts: string[], size: number, freeCenter: boolean): BingoCard {
  const free = freeIndex(size, freeCenter)
  const pool = texts.slice()
  for (let i = pool.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  const cells: (string | null)[] = []
  let k = 0
  for (let i = 0; i < size * size; i++) cells.push(i === free ? null : pool[k++] ?? '')
  return { v: 1, size, freeCenter: free !== null, cells, marked: [], seenLines: [], staleHiddenFor: null }
}

/** «5×5», «4×4». */
export function sizeLabel(size: number): string {
  return `${size}×${size}`
}

/** Українська множина: forms = [1, 2–4, 5+]. */
export function plural(n: number, forms: [string, string, string]): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return forms[0]
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return forms[1]
  return forms[2]
}

// ── Спільна табличка: особисте поверх неї ─────────────────────────────────
// Сама табличка й закреслення в режимі shared живуть на сервері, але закритий
// банер «БІНГО!» і схована підказка «застаріла» — справа кожного. Тримаємо їх
// тут, прив'язаними до id таблички: нова табличка — чистий аркуш.

const SHARED_PREFIX = 'spin_bingo_shared:'

export interface SharedPrefs {
  cardId: string
  seenLines: string[]
  staleHiddenFor: string | null
}

export function loadSharedPrefs(token: string, cardId: string): SharedPrefs {
  const empty: SharedPrefs = { cardId, seenLines: [], staleHiddenFor: null }
  try {
    const raw = localStorage.getItem(SHARED_PREFIX + token)
    if (!raw) return empty
    const p = JSON.parse(raw) as Partial<SharedPrefs>
    if (!p || p.cardId !== cardId) return empty
    return {
      cardId,
      seenLines: Array.isArray(p.seenLines) ? p.seenLines.filter((s) => typeof s === 'string') : [],
      staleHiddenFor: typeof p.staleHiddenFor === 'string' ? p.staleHiddenFor : null,
    }
  } catch {
    return empty
  }
}

export function saveSharedPrefs(token: string, prefs: SharedPrefs): void {
  try {
    localStorage.setItem(SHARED_PREFIX + token, JSON.stringify(prefs))
  } catch {
    // Без сховища банер просто покажеться знову після перезавантаження.
  }
}
