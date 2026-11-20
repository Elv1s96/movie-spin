// «Мої бінго»: дошки, які цей браузер створив або відкривав. Лише список
// посилань у localStorage — самі дошки живуть на сервері. Без реєстрації,
// тож на іншому пристрої списку не буде; це свідомий вибір.

import type { BingoBoard, BingoMode } from '../api/bingo'

const KEY = 'spin_bingo_boards'
/** Старі записи відсікаємо, щоб список не ріс безкінечно. */
const MAX = 50

export interface SavedBoard {
  token: string
  title: string
  size: number
  mode: BingoMode
  /** Дошку створили саме в цьому браузері. */
  created: boolean
  /** Коли відкривали востаннє (мс) — за цим сортуємо. */
  openedAt: number
}

function isSaved(x: unknown): x is SavedBoard {
  if (!x || typeof x !== 'object') return false
  const b = x as Partial<SavedBoard>
  return typeof b.token === 'string' && typeof b.title === 'string' && typeof b.openedAt === 'number'
}

export function listSavedBoards(): SavedBoard[] {
  try {
    const raw = localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(isSaved)
      .map((b): SavedBoard => ({
        ...b,
        size: typeof b.size === 'number' ? b.size : 5,
        mode: b.mode === 'shared' ? 'shared' : 'personal',
        created: b.created === true,
      }))
      .sort((a, b) => b.openedAt - a.openedAt)
  } catch {
    return []
  }
}

function write(list: SavedBoard[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)))
  } catch {
    // Приватний режим — просто без списку.
  }
}

/** Додає дошку в список або оновлює її назву, режим і час відкриття. */
export function rememberBoard(board: BingoBoard, opts: { created?: boolean } = {}): void {
  const list = listSavedBoards()
  const prev = list.find((b) => b.token === board.token)
  const entry: SavedBoard = {
    token: board.token,
    title: board.title,
    size: board.size,
    mode: board.mode,
    created: opts.created === true || prev?.created === true,
    openedAt: Date.now(),
  }
  write([entry, ...list.filter((b) => b.token !== board.token)])
}

/** Прибирає дошку зі списку (сама дошка на сервері лишається). */
export function forgetBoard(token: string): void {
  write(listSavedBoards().filter((b) => b.token !== token))
}
