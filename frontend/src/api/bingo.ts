// Публічне API Бінго (/api/public/bingo) — без логіну, дошку адресує токен.
// Форми відповідей — як у backend/src/bingo/bingo.service.ts.
import axios from 'axios'
import { http, apiError } from './http'

export type BingoSize = 3 | 4 | 5
export const BINGO_SIZES: BingoSize[] = [3, 4, 5]
/** personal — у кожного своя табличка; shared — одна на всіх за посиланням. */
export type BingoMode = 'personal' | 'shared'
export const BINGO_MODES: BingoMode[] = ['personal', 'shared']
/** Ліміти з DTO бекенду. */
export const BINGO_TITLE_MAX = 60
export const BINGO_TEXT_MAX = 120

export interface BingoItem {
  id: string
  text: string
  createdAt: string
}

export interface BingoBoard {
  token: string
  title: string
  size: BingoSize
  /** Уже «ефективний»: для 4×4 сервер завжди повертає false. */
  freeCenter: boolean
  mode: BingoMode
  /** Спільна табличка; лише в режимі shared і лише коли її сформували. */
  sharedCard: SharedBingoCard | null
  createdAt: string
  updatedAt: string
  items: BingoItem[]
  /** Скільки варіантів треба на одну табличку (size² мінус вільний центр). */
  requiredCount: number
}

export interface SharedBingoCard {
  /** Міняється при кожному формуванні — нею клієнт підписує закреслення. */
  id: string
  size: BingoSize
  freeCenter: boolean
  /** Тексти клітинок; null — вільна клітинка. */
  cells: (string | null)[]
  marked: number[]
}

const base = '/public/bingo'

export async function createBoard(body: {
  title: string
  size: BingoSize
  freeCenter: boolean
  mode: BingoMode
}): Promise<BingoBoard> {
  const { data } = await http.post<BingoBoard>(base, body)
  return data
}

export async function fetchBoard(token: string): Promise<BingoBoard> {
  const { data } = await http.get<BingoBoard>(`${base}/${encodeURIComponent(token)}`)
  return data
}

export async function updateBoard(
  token: string,
  body: { size?: BingoSize; freeCenter?: boolean; mode?: BingoMode },
): Promise<BingoBoard> {
  const { data } = await http.patch<BingoBoard>(`${base}/${encodeURIComponent(token)}`, body)
  return data
}

export async function addItem(token: string, text: string): Promise<BingoItem> {
  const { data } = await http.post<BingoItem>(`${base}/${encodeURIComponent(token)}/items`, { text })
  return data
}

export async function removeItem(token: string, itemId: string): Promise<void> {
  await http.delete(`${base}/${encodeURIComponent(token)}/items/${encodeURIComponent(itemId)}`)
}

// ── Спільна табличка (режим shared) ───────────────────────────────────────
// Усі три відповідають повною дошкою.

export async function formSharedCard(token: string): Promise<BingoBoard> {
  const { data } = await http.post<BingoBoard>(`${base}/${encodeURIComponent(token)}/card`)
  return data
}

export async function setSharedMark(
  token: string,
  body: { cardId: string; index: number; marked: boolean },
): Promise<BingoBoard> {
  const { data } = await http.put<BingoBoard>(`${base}/${encodeURIComponent(token)}/card/marks`, body)
  return data
}

export async function resetSharedMarks(token: string, cardId: string): Promise<BingoBoard> {
  const { data } = await http.delete<BingoBoard>(`${base}/${encodeURIComponent(token)}/card/marks`, {
    data: { cardId },
  })
  return data
}

/** Табличку змінили, поки клієнт на неї дивився (409 card_changed). */
export function isCardChanged(e: unknown): boolean {
  return axios.isAxiosError(e) && e.response?.status === 409 && e.response.data?.code === 'card_changed'
}

/** Текст наявного варіанта з тіла 409, якщо це помилка дубліката. */
export function duplicateText(e: unknown): string | null {
  if (!axios.isAxiosError(e) || e.response?.status !== 409) return null
  const t = e.response.data?.existingText
  return typeof t === 'string' ? t : ''
}

export function isNotFound(e: unknown): boolean {
  return axios.isAxiosError(e) && e.response?.status === 404
}

/** Повідомлення для людини: 429 і мережеві збої — своїми словами. */
export function bingoError(e: unknown): string {
  if (axios.isAxiosError(e)) {
    if (e.response?.status === 429) return 'Забагато змін за короткий час — зачекай хвилинку й спробуй ще раз.'
    if (!e.response) return 'Немає зв’язку із сервером. Перевір інтернет і спробуй ще раз.'
  }
  return apiError(e)
}
