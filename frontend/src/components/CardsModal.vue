<script setup lang="ts">
// Вікно поверх сторінки для розділу «Пісні»: словникова картка слова і форма
// нової картки. Верх із фіолетовим відсвітом (слот head), тіло з прокруткою,
// необов'язковий підвал. Саме тримає фокус усередині, закривається по Esc і
// кліку повз, блокує прокрутку сторінки. Закриття лише просить (emit close) —
// вирішує батько, бо у формі можуть бути незбережені зміни.
// Дизайн — design/Кінолесо · Пісні.html («Вікно слова»).
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { pendingConfirm } from '../lib/confirm'

defineProps<{ title: string; wide?: boolean }>()
const emit = defineEmits<{ close: [] }>()

const modal = ref<HTMLElement | null>(null)
const closeBtn = ref<HTMLButtonElement | null>(null)
let returnFocus: HTMLElement | null = null

function onKeydown(e: KeyboardEvent) {
  // Поки поверх відкрите вікно підтвердження, клавіші належать йому.
  if (pendingConfirm.value) return
  if (e.key === 'Escape') {
    e.preventDefault()
    emit('close')
  } else if (e.key === 'Tab' && modal.value) {
    const items = [...modal.value.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary, a[href]',
    )].filter((el) => el.offsetParent !== null)
    if (!items.length) return
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === modal.value)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }
}

onMounted(async () => {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  document.documentElement.style.overflow = 'hidden'
  window.addEventListener('keydown', onKeydown)
  await nextTick()
  closeBtn.value?.focus()
})
onBeforeUnmount(() => {
  document.documentElement.style.overflow = ''
  window.removeEventListener('keydown', onKeydown)
  if (returnFocus?.isConnected) returnFocus.focus()
})
</script>

<template>
  <Teleport to="body">
    <div class="cards-ui overlay" @mousedown.self="emit('close')">
      <div ref="modal" class="dict" :class="{ wide }" role="dialog" aria-modal="true" :aria-label="title" tabindex="-1">
        <div class="dict-top">
          <div><slot name="head"><p class="dict-title">{{ title }}</p></slot></div>
          <button ref="closeBtn" type="button" class="icon-btn" aria-label="Закрити" title="Закрити" @click="emit('close')">
            <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <div class="dict-body"><slot /></div>
        <div v-if="$slots.foot" class="dict-foot"><slot name="foot" /></div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.overlay {
  position: fixed; inset: 0; z-index: 100;
  background: rgba(4, 2, 12, 0.78); backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.dict {
  position: relative; display: flex; flex-direction: column; outline: none;
  width: min(460px, 100%); max-height: 100%;
  border: 1.5px solid var(--line); border-radius: 16px;
  background: linear-gradient(180deg, #1a1338 0%, #100a26 100%);
  box-shadow: 0 0 40px -10px var(--accent-3), 0 24px 60px rgba(0, 0, 0, 0.65);
}
.dict.wide { width: min(760px, 100%); }
.dict-top {
  flex: 0 0 auto; display: flex; align-items: flex-start; gap: 14px; padding: 26px 22px 20px 28px;
  border-radius: 15px 15px 0 0;
  background: radial-gradient(120% 130% at 0% 0%, rgba(163, 91, 255, 0.28) 0%, rgba(163, 91, 255, 0) 70%);
}
.dict-top > div { flex: 1; min-width: 0; }
.dict-title { font-size: 18px; font-weight: 700; line-height: 1.3; }
.dict-body { display: flex; flex-direction: column; min-height: 0; overflow-y: auto; }
.dict-foot {
  flex: 0 0 auto; display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 10px;
  padding: 16px 28px 22px; border-top: 1px solid var(--line-soft);
}

@media (max-width: 720px) {
  /* на телефоні вікно виїжджає знизу; широке (форма) — на весь екран */
  .overlay { align-items: flex-end; padding: 40px 0 0; }
  .dict { width: 100%; border-radius: 16px 16px 0 0; border-width: 1.5px 0 0; }
  .dict.wide { height: 100%; }
  .overlay:has(.dict.wide) { padding: 0; }
  .dict.wide, .dict.wide .dict-top { border-radius: 0; border: none; }
  .dict-top { padding: 24px 16px 18px 20px; }
  .dict.wide .dict-body { flex: 1; }
  .dict-foot { padding: 14px 20px 20px; }
  .dict-foot .btn { flex: 1; }
}
</style>
