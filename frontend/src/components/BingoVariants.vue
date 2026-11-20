<script setup lang="ts">
// Панель спільних варіантів дошки (макет: design/bingo/components/Variants.dc.html).
// Сама в API не ходить: дії передає батько функціями, які повертають
// результат, — так панель може показати помилку саме під полем.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { BINGO_MODES, BINGO_SIZES, BINGO_TEXT_MAX, type BingoItem, type BingoMode, type BingoSize } from '../api/bingo'
import { sizeLabel } from '../lib/bingo-card'

export type AddResult = { ok: true } | { duplicate: string } | { error: string }

const props = defineProps<{
  items: BingoItem[]
  size: BingoSize
  freeCenter: boolean
  mode: BingoMode
  requiredCount: number
  /** Табличку вже сформовано — список і налаштування згорнуті, щоб не заважали грі. */
  collapsible: boolean
  add: (text: string) => Promise<AddResult>
  remove: (id: string) => Promise<string | null>
  update: (body: { size: BingoSize; freeCenter: boolean; mode: BingoMode }) => Promise<string | null>
}>()

const STARTERS = ['Хтось заснув', 'Спойлер у чаті', 'Пауза на чай', 'Хтось каже «я це вже бачив»']

// ── Телефон: налаштування за замовчуванням згорнуті в рядок ────────────────
const mq = typeof window !== 'undefined' ? window.matchMedia('(max-width: 720px)') : null
const isMobile = ref(mq?.matches ?? false)
const onMq = (e: MediaQueryListEvent) => (isMobile.value = e.matches)
onMounted(() => mq?.addEventListener('change', onMq))
onBeforeUnmount(() => mq?.removeEventListener('change', onMq))

const listOpen = ref(!props.collapsible)
const settingsOpen = ref(!props.collapsible && !isMobile.value)
watch(
  () => props.collapsible,
  (c) => {
    listOpen.value = !c
    settingsOpen.value = !c && !isMobile.value
  },
)

// ── Лічильник і статус ─────────────────────────────────────────────────────
const count = computed(() => props.items.length)
const need = computed(() => props.requiredCount)
const enough = computed(() => count.value >= need.value)
const pct = computed(() => (need.value ? Math.min(100, Math.round((count.value / need.value) * 100)) : 0))
const sz = computed(() => sizeLabel(props.size))
const state = computed(() => (count.value === 0 ? 'none' : enough.value ? 'enough' : 'few'))

const statusText = computed(() => {
  if (count.value === 0) return `Для таблички ${sz.value} потрібно ${need.value}. Додавати може кожен.`
  if (!enough.value) return `Бракує ще ${need.value - count.value} — тоді можна формувати табличку ${sz.value}`
  if (count.value === need.value) return `Рівно стільки, скільки треба для ${sz.value}`
  return `Досить для ${sz.value} · у кожну табличку потрапить ${need.value} випадкових`
})

// ── Поле додавання ─────────────────────────────────────────────────────────
const draft = ref('')
const sending = ref(false)
const dupOf = ref<string | null>(null)
const serverError = ref('')
const field = ref<HTMLTextAreaElement | null>(null)

const chars = computed(() => draft.value.length)
const tooLong = computed(() => chars.value > BINGO_TEXT_MAX)
const errorText = computed(() => {
  if (tooLong.value)
    return `Задовго: ${chars.value} символів. Максимум — ${BINGO_TEXT_MAX}, а на телефоні найкраще читається до 40.`
  if (dupOf.value !== null)
    return dupOf.value
      ? `Такий варіант уже є: «${dupOf.value}». Великі літери й зайві пробіли не враховуємо.`
      : 'Такий варіант уже є. Великі літери й зайві пробіли не враховуємо.'
  return serverError.value
})
const fieldInvalid = computed(() => tooLong.value || dupOf.value !== null)

// Помилка дубліката стосується конкретного тексту — щойно його правлять, ховаємо.
watch(draft, () => {
  dupOf.value = null
  serverError.value = ''
})

async function submitText(raw: string, fromField: boolean) {
  const text = raw.trim().replace(/\s+/g, ' ')
  if (!text || sending.value) return
  if (text.length > BINGO_TEXT_MAX) return
  sending.value = true
  serverError.value = ''
  try {
    const res = await props.add(text)
    if ('ok' in res) {
      if (fromField) draft.value = ''
    } else if ('duplicate' in res) {
      if (!fromField) draft.value = raw
      await nextTick()
      dupOf.value = res.duplicate
    } else {
      serverError.value = res.error
    }
  } finally {
    sending.value = false
    if (fromField) field.value?.focus()
  }
}

function onSubmit() {
  if (tooLong.value) return
  submitText(draft.value, true)
}

function onKeydown(e: KeyboardEvent) {
  // Enter — додати, Shift+Enter — новий рядок. Під час набору через IME не чіпаємо.
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    onSubmit()
  }
}

// ── Видалення ──────────────────────────────────────────────────────────────
const removing = ref<string | null>(null)
async function onRemove(item: BingoItem) {
  if (removing.value) return
  removing.value = item.id
  serverError.value = ''
  const err = await props.remove(item.id)
  removing.value = null
  if (err) serverError.value = err
}

function num(i: number): string {
  return String(i + 1).padStart(2, '0')
}

// ── Налаштування дошки ─────────────────────────────────────────────────────
// Бажаний вільний центр пам'ятаємо окремо: на 4×4 сервер його вимикає, і при
// поверненні на 5×5 хочеться отримати його назад.
const freeWanted = ref(props.size % 2 === 1 ? props.freeCenter : true)
watch(
  () => [props.size, props.freeCenter] as const,
  ([s, f]) => {
    if (s % 2 === 1) freeWanted.value = f
  },
)
const freeDisabled = computed(() => props.size % 2 === 0)
const freeOn = computed(() => props.freeCenter && !freeDisabled.value)
const MODE_LABEL: Record<BingoMode, string> = { personal: 'Кожному свою', shared: 'Одна на всіх' }
const settingsSummary = computed(
  () => sz.value + (freeOn.value ? ' · вільний центр' : '') + ' · ' + MODE_LABEL[props.mode].toLowerCase(),
)
const saving = ref(false)
const settingsError = ref('')

async function save(body: { size: BingoSize; freeCenter: boolean; mode: BingoMode }) {
  if (saving.value) return
  saving.value = true
  settingsError.value = ''
  const err = await props.update(body)
  saving.value = false
  if (err) settingsError.value = err
}

function pickSize(s: BingoSize) {
  if (s === props.size) return
  save({ size: s, freeCenter: freeWanted.value, mode: props.mode })
}

function toggleFree() {
  if (freeDisabled.value) return
  freeWanted.value = !freeOn.value
  save({ size: props.size, freeCenter: freeWanted.value, mode: props.mode })
}

function pickMode(m: BingoMode) {
  if (m === props.mode) return
  save({ size: props.size, freeCenter: freeWanted.value, mode: m })
}
</script>

<template>
  <section class="variants" aria-label="Варіанти">
    <div class="head">
      <div class="head-text">
        <h2 class="title">Варіанти</h2>
        <p class="status" :class="state">{{ statusText }}</p>
      </div>
      <div class="counter" :class="state" :aria-label="`${count} варіантів, потрібно ${need}`">
        {{ count }}<span v-if="state === 'few'" class="need">з {{ need }}</span>
        <svg v-if="state === 'enough'" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="check">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </div>
    </div>
    <div class="progress" :class="state" aria-hidden="true"><div :style="{ width: `${pct}%` }" /></div>

    <form class="add" @submit.prevent="onSubmit">
      <label for="variant-input" class="sr-only">Новий варіант</label>
      <div class="add-row">
        <textarea
          id="variant-input"
          ref="field"
          v-model="draft"
          class="field-ta"
          :class="{ invalid: fieldInvalid }"
          rows="2"
          placeholder="Що може статися? Напр., «Хтось заснув»"
          :aria-invalid="fieldInvalid ? 'true' : 'false'"
          aria-describedby="variant-msg"
          @keydown="onKeydown"
        />
        <button type="submit" class="btn add-btn" :disabled="sending">
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
          Додати
        </button>
      </div>
      <div class="msg-row">
        <p v-if="errorText" id="variant-msg" role="alert" class="msg error">
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5" /><path d="M12 16.5v.01" /></svg>
          <span>{{ errorText }}</span>
        </p>
        <p v-else id="variant-msg" class="msg">Enter — додати. Короткі варіанти краще читаються на телефоні.</p>
        <span class="chars" :class="{ over: tooLong }">{{ chars }}/{{ BINGO_TEXT_MAX }}</span>
      </div>
    </form>

    <div v-if="count === 0" class="empty">
      <div class="empty-title">Поки жодного варіанта</div>
      <p class="empty-text">Додайте перший — його одразу побачать усі, хто має посилання. Можна почати з готових:</p>
      <div class="chips">
        <button
          v-for="s in STARTERS"
          :key="s"
          type="button"
          class="btn chip"
          :disabled="sending"
          @click="submitText(s, false)"
        >
          <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
          {{ s }}
        </button>
      </div>
    </div>

    <template v-else>
      <ul v-if="listOpen" id="variants-list" class="list" :class="{ short: collapsible }">
        <li v-for="(it, i) in items" :key="it.id" class="row">
          <span class="num">{{ num(i) }}</span>
          <span class="row-text">{{ it.text }}</span>
          <button
            type="button"
            class="del"
            :aria-label="`Видалити «${it.text}»`"
            :disabled="removing === it.id"
            @click="onRemove(it)"
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </li>
      </ul>

      <div v-if="collapsible && !listOpen" class="collapsed">
        <p class="collapsed-text">Список згорнуто, щоб не заважав грі. Додавати можна будь-коли.</p>
        <button type="button" class="btn btn-sm sm-btn" aria-expanded="false" aria-controls="variants-list" @click="listOpen = true">
          Усі {{ count }}
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      </div>
      <div v-else-if="collapsible" class="collapsed end">
        <button type="button" class="btn btn-sm sm-btn" aria-expanded="true" aria-controls="variants-list" @click="listOpen = false">
          Згорнути
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6" /></svg>
        </button>
      </div>
    </template>

    <div v-if="settingsOpen" id="board-settings" class="settings">
      <h3 class="settings-title">Налаштування дошки</h3>
      <div role="radiogroup" aria-label="Розмір таблички" class="seg">
        <button
          v-for="s in BINGO_SIZES"
          :key="s"
          type="button"
          role="radio"
          class="seg-btn"
          :class="{ active: s === size }"
          :aria-checked="s === size ? 'true' : 'false'"
          :disabled="saving"
          @click="pickSize(s)"
        >{{ sizeLabel(s) }}</button>
      </div>
      <div class="free" :class="{ off: freeDisabled }">
        <div class="free-text">
          <span class="free-title">Вільна клітинка в центрі</span>
          <span class="free-hint">{{
            freeDisabled ? `Лише для 3×3 і 5×5 — у ${sz} немає центру` : 'Зараховується одразу, до бінго на крок ближче'
          }}</span>
        </div>
        <button
          type="button"
          role="switch"
          class="switch"
          :class="{ on: freeOn }"
          :aria-checked="freeOn ? 'true' : 'false'"
          aria-label="Вільна клітинка в центрі"
          :disabled="freeDisabled || saving"
          @click="toggleFree"
        ><span /></button>
      </div>
      <div role="radiogroup" aria-label="Табличка" class="seg seg-2">
        <button
          v-for="m in BINGO_MODES"
          :key="m"
          type="button"
          role="radio"
          class="seg-btn seg-mode"
          :class="{ active: m === mode }"
          :aria-checked="m === mode ? 'true' : 'false'"
          :disabled="saving"
          @click="pickMode(m)"
        >{{ MODE_LABEL[m] }}</button>
      </div>
      <p v-if="settingsError" role="alert" class="msg error"><span>{{ settingsError }}</span></p>
      <p class="settings-note">Зміна розміру не чіпає варіанти. Учасникам запропонуємо сформувати табличку заново.</p>
    </div>
    <button
      v-else
      type="button"
      class="settings-row"
      aria-expanded="false"
      aria-controls="board-settings"
      @click="settingsOpen = true"
    >
      <span class="settings-row-title">Налаштування дошки</span>
      <span class="settings-row-value">
        {{ settingsSummary }}
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
      </span>
    </button>
  </section>
</template>

<style scoped>
.variants {
  position: relative;
  display: flex; flex-direction: column; gap: 16px;
  width: 100%;
  padding: 20px;
  color: var(--ink);
  border-radius: var(--radius);
  background: linear-gradient(180deg, rgba(24, 17, 48, 0.9) 0%, rgba(13, 8, 28, 0.94) 100%);
  border: 1.5px solid var(--line);
  box-shadow: 0 0 22px -12px var(--accent-3), 0 10px 30px rgba(0, 0, 0, 0.45);
  transition: border-color 0.18s, box-shadow 0.18s;
}
/* Фокус у полі підсвічує всю картку — як у макеті екрана 2. */
.variants:has(.field-ta:focus) {
  border-color: var(--accent);
  box-shadow: 0 0 24px -4px rgba(255, 45, 149, 0.55), 0 10px 30px rgba(0, 0, 0, 0.45);
}

.head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.head-text { display: flex; flex-direction: column; gap: 6px; }
.title { margin: 0; font-size: 12px; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase; color: var(--ink-dim); }
.status { margin: 0; font-size: 13px; line-height: 1.45; color: var(--ink-dim); }
.status.none { color: var(--ink-muted); }
.status.few { color: #ffb08f; }

.counter {
  flex: 0 0 auto;
  display: flex; align-items: baseline; gap: 6px;
  font-size: 22px; font-weight: 800; white-space: nowrap;
  color: var(--ink-faint);
}
.counter.few { color: var(--accent-5); text-shadow: 0 0 14px rgba(255, 122, 69, 0.55); }
.counter.enough { color: var(--accent-4); text-shadow: 0 0 14px rgba(57, 255, 168, 0.55); }
.need { font-size: 13px; font-weight: 700; color: var(--ink-faint); text-shadow: none; }
.check { align-self: center; }

.progress { height: 4px; border-radius: 999px; background: rgba(140, 100, 255, 0.18); overflow: hidden; }
.progress > div { height: 100%; border-radius: 999px; background: var(--ink-faint); transition: width 0.25s; }
.progress.few > div { background: var(--accent-5); box-shadow: 0 0 10px var(--accent-5); }
.progress.enough > div { background: var(--accent-4); box-shadow: 0 0 10px var(--accent-4); }

.add { display: flex; flex-direction: column; gap: 8px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.add-row { display: flex; gap: 8px; align-items: stretch; }
.field-ta {
  flex: 1 1 auto; min-width: 0;
  resize: none;
  padding: 11px 14px;
  font-size: 14px; line-height: 1.4;
  color: var(--ink);
  background: rgba(10, 5, 24, 0.6);
  border: 1.5px solid var(--line-soft);
  border-radius: 10px;
  outline: none;
  transition: border-color 0.18s, box-shadow 0.18s;
}
.field-ta::placeholder { color: var(--ink-faint); }
.field-ta:hover { border-color: var(--line); }
.field-ta:focus {
  border-color: var(--accent-2);
  box-shadow: 0 0 0 3px rgba(34, 224, 255, 0.12), 0 0 16px rgba(34, 224, 255, 0.25);
}
.field-ta.invalid, .field-ta.invalid:focus {
  border-color: var(--danger);
  box-shadow: 0 0 0 3px rgba(255, 77, 109, 0.14), 0 0 14px rgba(255, 77, 109, 0.25);
}
.add-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  padding: 0 16px; min-height: 44px; white-space: nowrap;
}
.variants:has(.field-ta:focus) .add-btn { border-color: var(--accent-2); color: var(--accent-2); }

.msg-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; min-height: 18px; }
.msg { margin: 0; font-size: 12px; line-height: 1.45; color: var(--ink-faint); }
.msg.error { display: flex; gap: 6px; align-items: flex-start; font-size: 12.5px; color: var(--danger); }
.msg.error svg { flex: 0 0 auto; margin-top: 1px; }
.chars { flex: 0 0 auto; font-size: 12px; font-weight: 700; letter-spacing: 0.04em; color: var(--ink-faint); }
.chars.over { color: var(--danger); }

.empty {
  display: flex; flex-direction: column; gap: 12px;
  padding: 20px;
  border: 1.5px dashed var(--line);
  border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.015);
}
.empty-title { font-size: 15px; font-weight: 700; }
.empty-text { margin: 0; font-size: 13px; line-height: 1.5; color: var(--ink-muted); }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 8px 12px; min-height: 36px;
  font-size: 12px; font-weight: 600; text-transform: none; letter-spacing: 0;
}

.list {
  list-style: none; margin: 0; padding: 0 6px 0 0;
  border-top: 1px solid rgba(140, 100, 255, 0.16);
  max-height: 336px; overflow-y: auto;
}
.list.short { max-height: 260px; }
.row {
  display: flex; align-items: center; gap: 12px;
  padding: 6px 0 6px 2px;
  border-bottom: 1px solid rgba(140, 100, 255, 0.16);
}
.num { flex: 0 0 22px; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; color: var(--ink-faint); }
.row-text { flex: 1 1 auto; min-width: 0; font-size: 13.5px; line-height: 1.4; color: var(--ink); overflow-wrap: break-word; }
.del {
  flex: 0 0 auto;
  width: 32px; height: 32px;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: 8px;
  background: transparent; color: var(--ink-faint);
  cursor: pointer;
  transition: color 0.18s, background 0.18s;
}
.del:hover:not(:disabled) { color: var(--danger); background: rgba(255, 77, 109, 0.1); }
.del:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
.del:disabled { opacity: 0.4; cursor: progress; }

.collapsed { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 4px; }
.collapsed.end { justify-content: flex-end; padding-top: 0; }
.collapsed-text { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--ink-faint); }
.sm-btn { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; white-space: nowrap; flex: 0 0 auto; }

.settings {
  display: flex; flex-direction: column; gap: 12px;
  padding-top: 16px;
  border-top: 1px solid var(--line-soft);
}
.settings-title { margin: 0; font-size: 11px; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase; color: var(--ink-muted); }
.seg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.seg-btn {
  min-height: 44px;
  border-radius: 8px;
  font-size: 14px; font-weight: 800; letter-spacing: 0.06em;
  cursor: pointer;
  border: 1.5px solid var(--line-soft);
  color: var(--ink-dim);
  background: rgba(255, 255, 255, 0.02);
  transition: border-color 0.18s, box-shadow 0.18s;
}
.seg-btn:hover:not(:disabled) { border-color: var(--accent-2); }
.seg-btn:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
.seg-btn.active {
  border-color: var(--accent); color: var(--accent);
  background: rgba(255, 45, 149, 0.12);
  box-shadow: 0 0 14px rgba(255, 45, 149, 0.3);
  text-shadow: 0 0 10px rgba(255, 45, 149, 0.5);
}
.seg-btn:disabled:not(.active) { cursor: progress; }
.seg-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.seg-mode { font-size: 11.5px; letter-spacing: 0.1em; text-transform: uppercase; }

.free { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.free.off { opacity: 0.45; }
.free-text { display: flex; flex-direction: column; gap: 2px; }
.free-title { font-size: 13.5px; font-weight: 600; }
.free-hint { font-size: 12px; color: var(--ink-faint); }

.switch {
  position: relative; flex: 0 0 auto;
  width: 46px; height: 26px;
  border-radius: 999px; padding: 0;
  cursor: pointer;
  border: 1.5px solid var(--line);
  background: rgba(10, 5, 24, 0.6);
}
.switch span {
  position: absolute; top: 3px; left: 3px;
  width: 17px; height: 17px; border-radius: 50%;
  background: var(--ink-faint);
  transition: left 0.18s;
}
.switch.on { border-color: var(--accent); background: rgba(255, 45, 149, 0.25); box-shadow: 0 0 12px rgba(255, 45, 149, 0.4); }
.switch.on span { left: 23px; background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.switch:disabled { cursor: not-allowed; }
.switch:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
.settings-note { margin: 0; font-size: 12px; line-height: 1.45; color: var(--ink-faint); }

.settings-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  width: 100%; min-height: 48px;
  padding: 0 4px 0 0;
  border: none; border-top: 1px solid var(--line-soft); border-radius: 0;
  background: transparent; color: var(--ink-muted);
  cursor: pointer; text-align: left;
}
.settings-row:hover { color: var(--accent-2); }
.settings-row:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
.settings-row-title { font-size: 11px; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase; padding-top: 12px; }
.settings-row-value { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--ink-dim); padding-top: 12px; white-space: nowrap; }

/* Телефон: параметри layout="m" з макета */
@media (max-width: 720px) {
  .variants { padding: 16px; }
  .field-ta { font-size: 16px; }
  .add-row { flex-wrap: wrap; }
  .field-ta { flex: 1 1 100%; }
  .add-btn { flex: 1 1 100%; }
  .chip { min-height: 40px; }
  .list, .list.short { max-height: none; overflow: visible; }
  .row { padding: 2px 0 2px 2px; }
  .del { width: 44px; height: 44px; }
  .collapsed { flex-wrap: wrap; }
}
</style>
