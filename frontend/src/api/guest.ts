// Сесія гостя, що увійшов через Discord на сторінці спільного посилання.
//
// Це не той самий вхід, що в stores/auth: у гостя немає акаунта в застосунку,
// свого списку й коліс — лише особистість, щоб за один фільм могли голосувати
// кілька людей і було видно хто. Тому й токен окремий, під своїм ключем.
import { ref } from 'vue'
import { http } from './http'
import type { GuestProfile } from '../types'

const TOKEN_KEY = 'spin_guest_token'

/** Поточний гість; null — ще не входив або вихід/протухлий токен. */
export const guest = ref<GuestProfile | null>(null)

export function guestToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

/** Заголовок для маршрутів голосування (перебиває токен власника в http). */
export function guestAuthHeader() {
  const token = guestToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

/**
 * Забирає токен, який бекенд поклав у #guest=… після повернення з Discord,
 * і одразу чистить адресу — щоб токен не лишався в історії браузера.
 * Повертає true, якщо Discord-логін зірвався (#guest_error).
 */
export function captureGuestFromHash(): boolean {
  const hash = window.location.hash.replace(/^#/, '')
  if (!hash) return false
  const params = new URLSearchParams(hash)
  const token = params.get('guest')
  const failed = params.get('guest_error') === '1'
  if (token) localStorage.setItem(TOKEN_KEY, token)
  if (token || failed) {
    history.replaceState(null, '', window.location.pathname + window.location.search)
  }
  return failed
}

/** Перевіряє збережений токен і підтягує профіль. Мовчазна: помилка = вихід. */
export async function loadGuest(): Promise<void> {
  if (!guestToken()) return
  try {
    const { data } = await http.get<GuestProfile>('/public/guest/me', {
      headers: guestAuthHeader(),
    })
    guest.value = data
  } catch {
    guestLogout()
  }
}

/** Веде на Discord; звідти бекенд поверне назад на цю ж сторінку посилання. */
export function guestLogin(shareToken: string): void {
  window.location.href = `/api/public/guest/discord?token=${encodeURIComponent(shareToken)}`
}

export function guestLogout(): void {
  localStorage.removeItem(TOKEN_KEY)
  guest.value = null
}
