<script setup lang="ts">
// /bingo — створення дошки бінго без реєстрації (макет: screens/01-create).
// Після створення ведемо на /bingo/:token — це посилання й кидають друзям.
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import BingoHeader from '../components/BingoHeader.vue'
import BingoGrid from '../components/BingoGrid.vue'
import {
  BINGO_MODES,
  BINGO_SIZES,
  BINGO_TITLE_MAX,
  bingoError,
  createBoard,
  type BingoMode,
  type BingoSize,
} from '../api/bingo'
import { plural, sizeLabel } from '../lib/bingo-card'
import { forgetBoard, listSavedBoards, rememberBoard, type SavedBoard } from '../lib/bingo-history'
import { askConfirm } from '../lib/confirm'

const router = useRouter()

const title = ref('')
const size = ref<BingoSize>(5)
const mode = ref<BingoMode>('personal')
const MODE_INFO: Record<BingoMode, { label: string; sub: string }> = {
  personal: { label: 'Кожному свою', sub: 'своя розкладка й закреслення' },
  shared: { label: 'Одна на всіх', sub: 'закреслюєте разом' },
}
const freeWanted = ref(true)
const freeDisabled = computed(() => size.value % 2 === 0)
const freeOn = computed(() => freeWanted.value && !freeDisabled.value)
const need = computed(() => size.value * size.value - (freeOn.value ? 1 : 0))
const freeHint = computed(() =>
  freeDisabled.value
    ? `У ${sizeLabel(size.value)} немає центральної клітинки — доступно лише для 3×3 і 5×5`
    : 'Зараховується одразу — до бінго на крок ближче. Лише для 3×3 і 5×5.',
)

const sending = ref(false)
const error = ref('')
const canSubmit = computed(() => title.value.trim().length > 0 && !sending.value)

async function submit() {
  if (!canSubmit.value) return
  sending.value = true
  error.value = ''
  try {
    const board = await createBoard({
      title: title.value.trim(),
      size: size.value,
      freeCenter: freeOn.value,
      mode: mode.value,
    })
    rememberBoard(board, { created: true })
    await router.push({ name: 'bingo-board', params: { token: board.token } })
  } catch (e) {
    error.value = bingoError(e)
  } finally {
    sending.value = false
  }
}

// ── Мої бінго ──────────────────────────────────────────────────────────────
// Список живе в цьому браузері (lib/bingo-history.ts).
const saved = ref<SavedBoard[]>(listSavedBoards())

async function forget(b: SavedBoard) {
  const ok = await askConfirm({
    title: 'Прибрати зі списку?',
    text: `«${b.title}» зникне з «Моїх бінго» в цьому браузері. Сама дошка лишиться — її можна відкрити за посиланням.`,
    confirmText: 'Прибрати',
  })
  if (!ok) return
  forgetBoard(b.token)
  saved.value = listSavedBoards()
}

function when(ms: number): string {
  const d = new Date(ms)
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  return sameDay
    ? `сьогодні, ${d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}`
    : d.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })
}

// Табличка-приклад: тексти й закреслення з макета, рядок 3 заповнено.
const DEMO_ITEMS = [
  'Хтось заснув',
  'Хтось каже «я це вже бачив»',
  'Спойлер у чаті',
  'Пауза на чай',
  'Закінчився попкорн',
  'Хтось дивиться в телефон під час головної сцени',
  'Сперечаємось, хто вбивця',
  'Кіт пройшов по пульту',
  'Субтитри не встигають',
  'Хтось плаче (і заперечує)',
  '«А це хто взагалі?»',
  'Звук то шепоче, то оглушує',
  'Головний герой робить очевидно дурну річ, і вся кімната хором кричить «Не йди туди!», а він, звісно, йде в підвал',
  'Хтось гуглить акторів',
  'Флешбек, якого ніхто не зрозумів',
  'Хтось пішов по піцу й пропустив твіст',
  'Сцена після титрів',
  '«Книжка була краща»',
  'Хтось цитує репліку раніше за героя',
  'Інтернет завис',
  'Сусіди стукають у стіну',
  'Хтось питає, скільки ще лишилось',
  'Ковдр на всіх не вистачає',
  'Хтось вгадав фінал у перші десять хвилин',
  'Пауза, бо хтось не розчув репліку',
]
const demoCells = Array.from({ length: 25 }, (_, i) => (i === 12 ? null : DEMO_ITEMS[(i * 7) % DEMO_ITEMS.length]))
const demoMarked = [1, 4, 7, 10, 11, 13, 14, 19, 23]
</script>

<template>
  <BingoHeader />
  <main class="create">
    <div class="left">
      <div class="intro">
        <div class="eyebrow">Бінго для кіновечора</div>
        <h1 class="h1">Створи дошку й кинь посилання друзям</h1>
        <p class="lead">
          Складіть разом список того, що може статися під час фільму. Грайте кожен на своїй випадковій
          табличці або всі разом на одній — і закреслюйте, що збулося. Заповнили лінію — кричіть «Бінго!»
        </p>
      </div>

      <ol class="steps">
        <li><span class="step s1">1</span>Створи дошку</li>
        <li><span class="step s2">2</span>Кинь посилання в чат</li>
        <li><span class="step s3">3</span>Закреслюй, що збулося</li>
      </ol>

      <form class="card form" @submit.prevent="submit">
        <div class="group">
          <label for="board-name" class="label">Назва дошки</label>
          <input
            id="board-name"
            v-model="title"
            class="field"
            type="text"
            :maxlength="BINGO_TITLE_MAX"
            placeholder="Напр., «Марафон Гаррі Поттера»"
            autocomplete="off"
          />
        </div>

        <fieldset class="group">
          <legend class="label legend">Розмір таблички</legend>
          <div role="radiogroup" aria-label="Розмір таблички" class="sizes">
            <button
              v-for="s in BINGO_SIZES"
              :key="s"
              type="button"
              role="radio"
              class="size"
              :class="{ active: s === size }"
              :aria-checked="s === size ? 'true' : 'false'"
              @click="size = s"
            >
              <span class="size-label">{{ sizeLabel(s) }}</span>
              <span class="size-sub">{{ s * s }} варіантів</span>
            </button>
          </div>
        </fieldset>

        <fieldset class="group">
          <legend class="label legend">Табличка</legend>
          <div role="radiogroup" aria-label="Табличка" class="sizes modes">
            <button
              v-for="m in BINGO_MODES"
              :key="m"
              type="button"
              role="radio"
              class="size mode"
              :class="{ active: m === mode }"
              :aria-checked="m === mode ? 'true' : 'false'"
              @click="mode = m"
            >
              <span class="mode-label">{{ MODE_INFO[m].label }}</span>
              <span class="size-sub">{{ MODE_INFO[m].sub }}</span>
            </button>
          </div>
        </fieldset>

        <div class="free" :class="{ off: freeDisabled }">
          <div class="free-text">
            <span id="free-label" class="free-title">Вільна клітинка в центрі</span>
            <span class="free-hint">{{ freeHint }}</span>
          </div>
          <button
            type="button"
            role="switch"
            class="switch"
            :class="{ on: freeOn }"
            aria-labelledby="free-label"
            :aria-checked="freeOn ? 'true' : 'false'"
            :disabled="freeDisabled"
            @click="freeWanted = !freeWanted"
          ><span /></button>
        </div>

        <div class="submit">
          <button type="submit" class="btn btn-primary submit-btn" :disabled="!canSubmit">
            {{ sending ? 'Створюємо…' : 'Створити дошку' }}
          </button>
          <p v-if="error" role="alert" class="error">{{ error }}</p>
          <p class="note">
            Без реєстрації · знадобиться {{ need }} {{ plural(need, ['варіант', 'варіанти', 'варіантів']) }} · додавати їх зможуть усі за посиланням
          </p>
        </div>
      </form>
    </div>

    <div class="card example">
      <div aria-hidden="true" class="sign">БІНГО!</div>
      <div class="eyebrow example-title">Так це виглядає в грі</div>
      <div class="example-grid">
        <BingoGrid :size="5" :cells="demoCells" :marked="demoMarked" free-center locked />
      </div>
      <p class="example-note">
        <template v-if="mode === 'shared'">Варіанти й табличка спільні: закреслює кожен, а бачать усі.</template>
        <template v-else>Варіанти спільні для всіх, а розкладка й закреслення — у кожного свої.</template>
      </p>
    </div>
  </main>

  <section v-if="saved.length" class="mine" aria-labelledby="mine-title">
    <div class="mine-head">
      <h2 id="mine-title" class="eyebrow mine-title">Мої бінго</h2>
      <span class="mine-note">Зберігаються в цьому браузері</span>
    </div>
    <ul class="mine-list">
      <li v-for="b in saved" :key="b.token" class="card mine-item">
        <router-link :to="{ name: 'bingo-board', params: { token: b.token } }" class="mine-link">
          <span class="mine-name">{{ b.title }}</span>
          <span class="mine-meta">
            {{ sizeLabel(b.size) }} · {{ b.mode === 'shared' ? 'одна на всіх' : 'у кожного своя' }}
            · {{ b.created ? 'створено' : 'відкрито' }} {{ when(b.openedAt) }}
          </span>
        </router-link>
        <button type="button" class="mine-del" :aria-label="`Прибрати «${b.title}» зі списку`" @click="forget(b)">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.create {
  max-width: 1160px;
  margin: 0 auto;
  padding: 56px 0 60px;
  display: flex; gap: 80px; align-items: flex-start;
}
.left { flex: 0 0 560px; display: flex; flex-direction: column; gap: 28px; min-width: 0; }
.intro { display: flex; flex-direction: column; gap: 10px; }
.h1 {
  margin: 0; font-size: 30px; line-height: 1.2;
  color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4);
}
.lead { margin: 0; font-size: 15px; line-height: 1.6; color: var(--ink-dim); max-width: 540px; }

.steps { list-style: none; margin: 0; padding: 0; display: flex; gap: 22px; }
.steps li {
  display: flex; align-items: center; gap: 10px;
  font-size: 12px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase;
  color: var(--ink-dim);
}
.step {
  width: 26px; height: 26px; flex: 0 0 auto;
  display: inline-flex; align-items: center; justify-content: center;
  border-radius: 50%; border: 1.5px solid currentColor;
  font-size: 12px; letter-spacing: 0;
}
.s1 { color: var(--accent-2); box-shadow: 0 0 10px #22e0ff66; }
.s2 { color: var(--accent); box-shadow: 0 0 10px #ff2d9566; }
.s3 { color: var(--accent-4); box-shadow: 0 0 10px #39ffa866; }

.card {
  border: 1.5px solid var(--line);
  border-radius: var(--radius);
  background: linear-gradient(180deg, rgba(24, 17, 48, 0.9) 0%, rgba(13, 8, 28, 0.94) 100%);
  box-shadow: 0 0 22px -12px var(--accent-3), 0 10px 30px rgba(0, 0, 0, 0.45);
}
.form { display: flex; flex-direction: column; gap: 22px; padding: 28px; }
.group { display: flex; flex-direction: column; gap: 8px; border: none; margin: 0; padding: 0; min-width: 0; }
.label { font-size: 11px; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase; color: var(--ink-dim); }
.legend { padding: 0; margin-bottom: 8px; }

.sizes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.size {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
  min-height: 84px;
  border-radius: 8px;
  cursor: pointer;
  border: 1.5px solid var(--line-soft);
  color: var(--ink);
  background: rgba(255, 255, 255, 0.02);
  transition: border-color 0.18s, box-shadow 0.18s;
}
.size:hover { border-color: var(--accent-2); }
.size:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
.size.active {
  border-color: var(--accent); color: var(--accent);
  background: rgba(255, 45, 149, 0.12);
  box-shadow: 0 0 16px rgba(255, 45, 149, 0.32);
}
.size-label { font-size: 22px; font-weight: 800; letter-spacing: 0.04em; }
.size.active .size-label { text-shadow: 0 0 12px rgba(255, 45, 149, 0.6); }
.size-sub { font-size: 11px; font-weight: 600; letter-spacing: 0.04em; color: var(--ink-muted); }
.size.active .size-sub { color: #ffb3d6; }

.free { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.free.off { opacity: 0.45; }
.free-text { display: flex; flex-direction: column; gap: 4px; }
.free-title { font-size: 14px; font-weight: 600; }
.free-hint { font-size: 12.5px; line-height: 1.45; color: var(--ink-muted); }
.switch {
  position: relative; flex: 0 0 auto;
  width: 50px; height: 28px;
  border-radius: 999px; padding: 0;
  cursor: pointer;
  border: 1.5px solid var(--line);
  background: rgba(10, 5, 24, 0.6);
}
.switch span {
  position: absolute; top: 3.5px; left: 3.5px;
  width: 18px; height: 18px; border-radius: 50%;
  background: var(--ink-faint);
  transition: left 0.18s;
}
.switch.on { border-color: var(--accent); background: rgba(255, 45, 149, 0.25); box-shadow: 0 0 12px rgba(255, 45, 149, 0.4); }
.switch.on span { left: 25px; background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.switch:disabled { cursor: not-allowed; }
.switch:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }

.submit { display: flex; flex-direction: column; gap: 10px; }
.submit-btn { width: 100%; min-height: 48px; font-size: 13px; }
.note { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--ink-faint); text-align: center; }
.error { margin: 0; font-size: 12.5px; line-height: 1.45; color: var(--danger); text-align: center; }

.example {
  flex: 1 1 auto; min-width: 0;
  position: relative;
  margin-top: 40px;
  padding: 28px;
  display: flex; flex-direction: column; gap: 18px; align-items: center;
}
.sign {
  position: absolute; top: -26px; right: -22px;
  padding: 8px 16px;
  border: 2px solid var(--accent-2); border-radius: 12px;
  background: rgba(10, 4, 24, 0.85);
  box-shadow: 0 0 16px rgba(34, 224, 255, 0.55), inset 0 0 14px rgba(34, 224, 255, 0.3);
  transform: rotate(6deg);
  font-size: 30px; font-weight: 900; letter-spacing: 0.06em;
  color: #ffe3f1;
  text-shadow: 0 0 4px var(--accent), 0 0 12px var(--accent), 0 0 26px var(--accent);
}
.example-title { align-self: flex-start; color: var(--ink-muted); }
.example-grid { width: 100%; max-width: 440px; }
.example-note { margin: 0; font-size: 13px; line-height: 1.5; color: var(--ink-muted); text-align: center; max-width: 420px; }

.modes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.mode { min-height: 72px; padding: 8px 10px; text-align: center; }
.mode-label { font-size: 13px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; }
.size.active .mode-label { text-shadow: 0 0 12px rgba(255, 45, 149, 0.6); }

/* Мої бінго */
.mine { max-width: 1160px; margin: 0 auto; padding: 0 0 72px; display: flex; flex-direction: column; gap: 16px; }
.mine-head { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; }
.mine-title { margin: 0; color: var(--ink-muted); }
.mine-note { font-size: 12px; color: var(--ink-faint); }
.mine-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 14px; }
.mine-item { display: flex; align-items: center; gap: 8px; padding: 4px 6px 4px 4px; transition: border-color 0.18s, box-shadow 0.18s; }
.mine-item:hover { border-color: var(--accent-2); box-shadow: 0 0 16px rgba(34, 224, 255, 0.3); }
.mine-link {
  flex: 1 1 auto; min-width: 0;
  display: flex; flex-direction: column; gap: 6px;
  padding: 14px 16px;
  text-decoration: none; border-radius: 10px;
}
.mine-link:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }
.mine-name { font-size: 15px; font-weight: 700; color: var(--accent-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mine-meta { font-size: 12px; color: var(--ink-muted); line-height: 1.4; }
.mine-del {
  flex: 0 0 auto; width: 36px; height: 36px;
  display: inline-flex; align-items: center; justify-content: center;
  border: 1.5px solid transparent; border-radius: 8px;
  background: transparent; color: var(--ink-faint); cursor: pointer;
}
.mine-del:hover { color: var(--danger); border-color: rgba(255, 77, 109, 0.4); }
.mine-del:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 2px; }

/* Вужчі за макет екрани: прибираємо фіксовані ширини */
@media (max-width: 1220px) {
  .create { padding-left: 24px; padding-right: 24px; gap: 48px; }
  .left { flex: 1 1 520px; }
  .mine { padding-left: 24px; padding-right: 24px; }
}
/* Телефон і вузький планшет — колонкою (власне рішення, макета 375px немає) */
@media (max-width: 900px) {
  .create { flex-direction: column; align-items: stretch; gap: 40px; padding: 28px 16px 48px; }
  .left { flex: none; }
  .example { margin-top: 8px; }
  .sign { right: 8px; top: -22px; font-size: 24px; }
}
@media (max-width: 720px) {
  .h1 { font-size: 24px; }
  .lead { font-size: 14px; }
  .steps { flex-direction: column; gap: 10px; }
  .form { padding: 20px; gap: 20px; }
  .size { min-height: 72px; }
  .size-label { font-size: 20px; }
  .field { font-size: 16px; }
  .example { padding: 20px 16px; }
  .mine { padding: 0 16px 48px; }
  .mine-head { flex-direction: column; gap: 4px; }
  .mine-list { grid-template-columns: minmax(0, 1fr); }
  .mine-del { width: 44px; height: 44px; }
}
</style>
