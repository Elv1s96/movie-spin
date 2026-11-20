<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { pendingConfirm, settleConfirm } from '../lib/confirm'

// Єдине на застосунок вікно підтвердження. Стан живе в lib/confirm.ts, тож
// будь-яка в'юшка просто робить `await askConfirm({ ... })`.

const confirmBtn = ref<HTMLButtonElement | null>(null)

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    settleConfirm(false)
  }
}

// Поки вікно відкрите — Esc скасовує, а фокус стоїть на кнопці підтвердження
// (тож Enter теж працює).
watch(pendingConfirm, async (open) => {
  if (open) {
    window.addEventListener('keydown', onKeydown)
    await nextTick()
    confirmBtn.value?.focus()
  } else {
    window.removeEventListener('keydown', onKeydown)
  }
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <Teleport to="body">
    <Transition name="confirm">
      <div
        v-if="pendingConfirm"
        class="confirm-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        @click.self="settleConfirm(false)"
      >
        <div class="confirm-modal">
          <div id="confirm-title" class="confirm-title">{{ pendingConfirm.title }}</div>
          <p v-if="pendingConfirm.text" class="confirm-text">{{ pendingConfirm.text }}</p>
          <div class="confirm-actions">
            <button class="btn btn-ghost" @click="settleConfirm(false)">
              {{ pendingConfirm.cancelText ?? 'Скасувати' }}
            </button>
            <button
              ref="confirmBtn"
              class="btn"
              :class="pendingConfirm.danger ? 'btn-danger' : 'btn-primary'"
              @click="settleConfirm(true)"
            >
              {{ pendingConfirm.confirmText ?? 'Підтвердити' }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.confirm-overlay {
  position: fixed; inset: 0; z-index: 200;
  background: rgba(4, 2, 12, 0.78); backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.confirm-modal {
  width: min(400px, 92vw);
  background: linear-gradient(180deg, #1a1338 0%, #100a26 100%);
  border: 1.5px solid var(--line); border-radius: 16px; padding: 24px;
  display: flex; flex-direction: column; gap: 10px;
  box-shadow: 0 0 40px -10px var(--accent-3), 0 24px 60px rgba(0, 0, 0, 0.65);
}
.confirm-title { font-size: 18px; font-weight: 700; line-height: 1.3; }
.confirm-text { font-size: 13.5px; line-height: 1.5; color: var(--ink-muted); }
.confirm-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 8px; }
.confirm-actions .btn { flex: 0 0 auto; }

.btn-danger {
  border: none; padding: 11.5px 19.5px;
  background: linear-gradient(100deg, var(--danger) 0%, #c81e4f 100%);
  color: #fff; font-weight: 800;
  box-shadow: 0 0 18px rgba(255, 77, 109, 0.45);
}
.btn-danger:hover { color: #fff; filter: brightness(1.08); box-shadow: 0 0 26px rgba(255, 77, 109, 0.65); }

.confirm-enter-active, .confirm-leave-active { transition: opacity 0.16s ease; }
.confirm-enter-active .confirm-modal, .confirm-leave-active .confirm-modal {
  transition: transform 0.16s ease;
}
.confirm-enter-from, .confirm-leave-to { opacity: 0; }
.confirm-enter-from .confirm-modal, .confirm-leave-to .confirm-modal { transform: scale(0.95); }

@media (max-width: 520px) {
  .confirm-actions { flex-direction: column-reverse; }
  .confirm-actions .btn { width: 100%; justify-content: center; }
}
</style>
