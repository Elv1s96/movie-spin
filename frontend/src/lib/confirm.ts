import { ref } from 'vue'

// Заміна window.confirm: питання ставиться через askConfirm(), а малює його
// один <ConfirmDialog /> у корені застосунку (App.vue).

export interface ConfirmOptions {
  /** Головний рядок — коротке питання. */
  title: string
  /** Пояснення дрібним шрифтом (наслідки дії). */
  text?: string
  /** Підпис кнопки підтвердження. */
  confirmText?: string
  /** Підпис кнопки скасування. */
  cancelText?: string
  /** Червона кнопка підтвердження — для незворотних дій (видалення). */
  danger?: boolean
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (ok: boolean) => void
}

export const pendingConfirm = ref<PendingConfirm | null>(null)

/** Показує вікно і чекає на відповідь: true — підтверджено, false — ні. */
export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  // Друге питання поверх першого не малюємо — попереднє вважаємо скасованим.
  pendingConfirm.value?.resolve(false)
  return new Promise<boolean>((resolve) => {
    pendingConfirm.value = { ...options, resolve }
  })
}

/** Закриває вікно з відповіддю (викликає ConfirmDialog). */
export function settleConfirm(ok: boolean) {
  const current = pendingConfirm.value
  pendingConfirm.value = null
  current?.resolve(ok)
}
