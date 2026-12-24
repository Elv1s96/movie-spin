<script setup lang="ts">
// Переклад субтитрів українською через Gemini. Браузер лише розбирає файли
// (кодування, репліки, таймкоди) і віддає їх бекенду завданнями; перекладає
// фонова черга на сервері, тож сторінку можна закрити. Тут — промпт, додавання
// файлів і стан завдань із опитуванням.
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { http, apiError } from '../api/http'
import { askConfirm } from '../lib/confirm'
import AppHeader from '../components/AppHeader.vue'
import { DEFAULT_PROMPT } from '../lib/subtitle-prompt'
import {
  ENCODINGS,
  buildSubtitles,
  decodeBytes,
  detectEncoding,
  parseSubtitles,
  translatedFileName,
  type Encoding,
  type ParsedSubtitles,
} from '../lib/subtitles'

interface Preset {
  id: string
  name: string
  prompt: string
}

interface ApiConfig {
  configured: boolean
  allowed: boolean
  /** Моделі в порядку переваги: перша — основна, решта — запасні. */
  models: string[]
}

/** Той самий ліміт, що й на бекенді (MAX_CUES_PER_JOB). */
const MAX_CUES = 8000
const MAX_FILE_BYTES = 5 * 1024 * 1024

// ---------- Пресети ----------
const presets = ref<Preset[]>([])
const selectedId = ref<string | null>(null)
const presetName = ref('')
const prompt = ref(DEFAULT_PROMPT)
const savingPreset = ref(false)
const presetNote = ref('')
const error = ref('')
const config = ref<ApiConfig | null>(null)

const selected = computed(() => presets.value.find((p) => p.id === selectedId.value) ?? null)
const dirty = computed(() =>
  selected.value
    ? selected.value.name !== presetName.value.trim() || selected.value.prompt !== prompt.value
    : false,
)
const hasPlaceholders = computed(() => /\[[^\]\n]{2,}\]/.test(prompt.value))

async function load() {
  error.value = ''
  try {
    const [c, p] = await Promise.all([
      http.get<ApiConfig>('/subtitles/config'),
      http.get<Preset[]>('/subtitles/presets'),
    ])
    config.value = c.data
    presets.value = p.data
    // Повертаємось до пресета, з яким працювали востаннє.
    const last = localStorage.getItem('spin_subtitle_preset')
    const initial = presets.value.find((x) => x.id === last) ?? presets.value[0]
    if (initial) applyPreset(initial)
  } catch (e) {
    error.value = apiError(e)
  }
}

function applyPreset(p: Preset) {
  selectedId.value = p.id
  presetName.value = p.name
  prompt.value = p.prompt
  presetNote.value = ''
  localStorage.setItem('spin_subtitle_preset', p.id)
}

async function pickPreset(p: Preset) {
  if (p.id === selectedId.value) return
  if (dirty.value) {
    const ok = await askConfirm({
      title: 'Є незбережені зміни в промпті',
      text: `Перейти до «${p.name}» і втратити їх?`,
      confirmText: 'Перейти',
    })
    if (!ok) return
  }
  applyPreset(p)
}

async function newPreset() {
  if (dirty.value) {
    const ok = await askConfirm({
      title: 'Є незбережені зміни в промпті',
      text: 'Почати новий пресет і втратити їх?',
      confirmText: 'Почати новий',
    })
    if (!ok) return
  }
  selectedId.value = null
  presetName.value = ''
  prompt.value = DEFAULT_PROMPT
  presetNote.value = ''
}

async function savePreset(asNew = false) {
  const name = presetName.value.trim()
  if (!name) {
    presetNote.value = 'Дай пресету назву — наприклад, назву серіалу.'
    return
  }
  if (!prompt.value.trim() || savingPreset.value) return
  savingPreset.value = true
  presetNote.value = ''
  error.value = ''
  try {
    if (selected.value && !asNew) {
      const { data } = await http.patch<Preset>(`/subtitles/presets/${selected.value.id}`, {
        name,
        prompt: prompt.value,
      })
      presets.value = presets.value.map((p) => (p.id === data.id ? data : p))
      applyPreset(data)
    } else {
      const { data } = await http.post<Preset>('/subtitles/presets', { name, prompt: prompt.value })
      presets.value.push(data)
      applyPreset(data)
    }
    presets.value.sort((a, b) => a.name.localeCompare(b.name, 'uk'))
    presetNote.value = 'Збережено'
  } catch (e) {
    error.value = apiError(e)
  } finally {
    savingPreset.value = false
  }
}

async function removePreset() {
  const p = selected.value
  if (!p) return
  const ok = await askConfirm({
    title: `Видалити пресет «${p.name}»?`,
    text: 'Промпт буде втрачено назавжди.',
    confirmText: 'Видалити',
    danger: true,
  })
  if (!ok) return
  error.value = ''
  try {
    await http.delete(`/subtitles/presets/${p.id}`)
    presets.value = presets.value.filter((x) => x.id !== p.id)
    localStorage.removeItem('spin_subtitle_preset')
    // Текст лишаємо в полі як чернетку — раптом видалили помилково.
    selectedId.value = null
    presetNote.value = 'Пресет видалено. Текст лишився в полі як чернетка.'
  } catch (e) {
    error.value = apiError(e)
  }
}

// ---------- Генерація промпту під твір ----------
const LANGUAGES = ['англійська', 'польська', 'іспанська', 'французька', 'німецька', 'італійська', 'корейська', 'японська']
const genTitle = ref('')
const genLanguage = ref('англійська')
const generating = ref(false)
const genError = ref('')
const promptEl = ref<HTMLTextAreaElement | null>(null)

/** Чи є в полі текст, який шкода втратити (не порожньо й не стартовий шаблон). */
const hasOwnText = computed(
  () => dirty.value || (!selected.value && !!prompt.value.trim() && prompt.value !== DEFAULT_PROMPT),
)

/**
 * Просить Gemini написати промпт під назву й мову. Результат — чернетка
 * нового пресета в полі: її треба перечитати й зберегти самому.
 */
async function generate() {
  const title = genTitle.value.trim()
  const language = genLanguage.value.trim()
  if (!title || language.length < 2 || generating.value) return
  if (hasOwnText.value) {
    const ok = await askConfirm({
      title: 'Замінити текст у полі згенерованим?',
      text: 'Незбережені зміни в промпті буде втрачено.',
      confirmText: 'Замінити',
    })
    if (!ok) return
  }
  generating.value = true
  genError.value = ''
  presetNote.value = ''
  try {
    const { data } = await http.post<{ prompt: string; searched: boolean }>(
      '/subtitles/presets/generate',
      { title, language },
      { timeout: 180_000 },
    )
    selectedId.value = null
    presetName.value = `${title} (${language})`.slice(0, 120)
    prompt.value = data.prompt
    presetNote.value = data.searched
      ? 'Чернетку згенеровано з пошуком Google — перечитай і збережи.'
      : 'Чернетку згенеровано з пам\'яті моделі, без пошуку — перевір назву, рік та імена і збережи.'
  } catch (e) {
    genError.value = apiError(e)
  } finally {
    generating.value = false
  }
}

/** Порожнє поле під власний готовий промпт. */
async function pasteOwn() {
  if (hasOwnText.value) {
    const ok = await askConfirm({
      title: 'Очистити поле під свій промпт?',
      text: 'Незбережені зміни в промпті буде втрачено.',
      confirmText: 'Очистити',
    })
    if (!ok) return
  }
  selectedId.value = null
  presetName.value = ''
  prompt.value = ''
  presetNote.value = 'Встав свій промпт у поле нижче, дай йому назву й збережи.'
  await nextTick()
  promptEl.value?.focus()
}

// ---------- Файли до перекладу ----------
interface Staged {
  key: number
  name: string
  bytes: Uint8Array
  encoding: Encoding
  parsed: ParsedSubtitles
}

const fileInput = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)
const staged = ref<Staged[]>([])
const fileErrors = ref<string[]>([])
const submitting = ref(false)
const submitError = ref('')
let stagedKey = 0

async function takeFiles(files: FileList | null | undefined) {
  fileErrors.value = []
  for (const file of Array.from(files ?? [])) {
    if (!/\.(srt|txt)$/i.test(file.name)) {
      fileErrors.value.push(`${file.name}: потрібен файл .srt або .txt`)
      continue
    }
    if (file.size > MAX_FILE_BYTES) {
      fileErrors.value.push(`${file.name}: файл завеликий (понад 5 МБ)`)
      continue
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const encoding = detectEncoding(bytes)
    const parsed = parseSubtitles(decodeBytes(bytes, encoding))
    if (!parsed.translatable) {
      fileErrors.value.push(`${file.name}: не знайдено жодної репліки`)
      continue
    }
    if (parsed.cues.length > MAX_CUES) {
      fileErrors.value.push(`${file.name}: забагато реплік (${parsed.cues.length})`)
      continue
    }
    staged.value.push({ key: ++stagedKey, name: file.name, bytes, encoding, parsed })
  }
}

/** Перечитує файл у вибраному кодуванні (коли авто-визначення схибило). */
function reparse(f: Staged) {
  f.parsed = parseSubtitles(decodeBytes(f.bytes, f.encoding))
}

function unstage(key: number) {
  staged.value = staged.value.filter((f) => f.key !== key)
}

function onDrop(e: DragEvent) {
  dragOver.value = false
  takeFiles(e.dataTransfer?.files)
}

function onPick(e: Event) {
  const input = e.target as HTMLInputElement
  takeFiles(input.files).finally(() => {
    input.value = '' // щоб ті самі файли можна було вибрати ще раз
  })
}

function sampleOf(f: Staged): string {
  const cue = f.parsed.cues.find((c) => c.text.trim())
  return cue ? cue.text.replace(/\n/g, ' / ') : ''
}

const canSubmit = computed(
  () =>
    staged.value.length > 0 &&
    staged.value.every((f) => f.parsed.translatable > 0) &&
    !!prompt.value.trim() &&
    !submitting.value &&
    !!config.value?.configured &&
    !!config.value?.allowed,
)

/** Віддає файли бекенду: далі він перекладає сам, сторінку можна закрити. */
async function submit() {
  if (!canSubmit.value) return
  submitting.value = true
  submitError.value = ''
  try {
    for (const f of [...staged.value]) {
      try {
        await http.post('/subtitles/jobs', {
          fileName: f.name,
          presetName: selected.value?.name ?? (presetName.value.trim() || undefined),
          prompt: prompt.value,
          kind: f.parsed.kind,
          cues: f.parsed.cues.map((c) => ({ head: c.head, text: c.text })),
          plainLines: f.parsed.plainLines,
          plainIndex: f.parsed.plainIndex,
        })
        unstage(f.key)
      } catch (e) {
        submitError.value = `${f.name}: ${apiError(e)}`
        break
      }
    }
  } finally {
    submitting.value = false
    await loadJobs()
  }
}

// ---------- Завдання (переклад іде на бекенді) ----------
type JobStatus = 'queued' | 'running' | 'waiting' | 'done' | 'failed' | 'cancelled'

interface Job {
  id: string
  fileName: string
  presetName: string | null
  status: JobStatus
  total: number
  done: number
  failedIds: number[]
  message: string | null
  waitUntil: string | null
  waitKind: 'minute' | 'day' | 'network' | null
  createdAt: string
  finishedAt: string | null
}

interface JobDetail {
  id: string
  fileName: string
  kind: 'srt' | 'plain'
  cues: { head: string[]; text: string }[]
  plainLines?: string[]
  plainIndex?: number[]
  translations: Record<string, string>
  failedIds: number[]
}

const jobs = ref<Job[]>([])
const jobsError = ref('')
/** «Зараз» для відліків у рядках очікування; оновлюється щосекунди. */
const now = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null
let ticks = 0
let loadingJobs = false

const isActive = (j: Job) => j.status === 'queued' || j.status === 'running' || j.status === 'waiting'
const hasActive = computed(() => jobs.value.some(isActive))
const hasFinished = computed(() => jobs.value.some((j) => !isActive(j)))
/** Ліміт спільний для всієї черги — показуємо його одним помітним рядком. */
const waitingJob = computed(() => jobs.value.find((j) => j.status === 'waiting') ?? null)

async function loadJobs() {
  if (loadingJobs) return
  loadingJobs = true
  try {
    const { data } = await http.get<Job[]>('/subtitles/jobs')
    jobs.value = data
    jobsError.value = ''
  } catch (e) {
    jobsError.value = apiError(e)
  } finally {
    loadingJobs = false
  }
}

function tick() {
  now.value = Date.now()
  ticks++
  // Поки щось перекладається — оновлюємо кожні 3 с, інакше зрідка.
  if (ticks % (hasActive.value ? 3 : 20) === 0) loadJobs()
}

function percent(j: Job): number {
  return j.total ? Math.min(100, Math.round((j.done / j.total) * 100)) : 0
}

function formatWait(ms: number): string {
  const sec = Math.max(1, Math.ceil(ms / 1000))
  if (sec < 90) return `${sec} с`
  const min = Math.ceil(sec / 60)
  if (min < 90) return `${min} хв`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} год ${m} хв` : `${h} год`
}

/** «через 40 с» або «приблизно о 09:47 (через 8 год 40 хв)». */
function whenText(iso: string | null): string {
  if (!iso) return 'незабаром'
  const at = new Date(iso)
  const left = at.getTime() - now.value
  if (left <= 0) return 'за мить'
  if (left < 2 * 60_000) return `через ${formatWait(left)}`
  const time = at.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })
  const today = new Date(now.value)
  const sameDay = at.toDateString() === today.toDateString()
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
  const day = sameDay
    ? ''
    : at.toDateString() === tomorrow.toDateString()
      ? 'завтра '
      : at.toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' }) + ' '
  return `приблизно ${day}о ${time} (через ${formatWait(left)})`
}

function waitText(j: Job): string {
  const when = whenText(j.waitUntil)
  if (j.waitKind === 'day') return `Вичерпано денний ліміт Gemini. Продовжу сам ${when}.`
  if (j.waitKind === 'minute') return `Вичерпано хвилинний ліміт Gemini. Продовжу сам ${when}.`
  return `Немає зв'язку з Gemini. Наступна спроба ${when}.`
}

function statusLabel(j: Job): string {
  switch (j.status) {
    case 'queued': return 'У черзі'
    case 'running': return 'Перекладається'
    case 'waiting': return 'Пауза'
    case 'done': return 'Готово'
    case 'failed': return 'Помилка'
    default: return 'Зупинено'
  }
}

function statusNote(j: Job): string {
  if (j.status === 'waiting') return waitText(j)
  if (j.status === 'failed') return j.message ?? 'Невідома помилка'
  if (j.status === 'queued') return 'Чекає, поки перекладуться попередні файли.'
  if (j.status === 'running') return j.message ?? ''
  if (j.status === 'done' && j.failedIds.length) {
    return `Не вдалося перекласти реплік: ${j.failedIds.length} — у файлі вони лишились мовою оригіналу. «Доперекласти» спробує ще раз.`
  }
  if (j.status === 'done') return j.message ?? ''
  if (j.status === 'cancelled') return 'Перекладене збережено — можна продовжити з того ж місця.'
  return ''
}

async function jobAction(j: Job, action: 'cancel' | 'resume') {
  jobsError.value = ''
  try {
    await http.post(`/subtitles/jobs/${j.id}/${action}`)
    delete details.value[j.id]
    await loadJobs()
  } catch (e) {
    jobsError.value = apiError(e)
  }
}

async function removeJob(j: Job) {
  const ok = await askConfirm({
    title: `Видалити «${j.fileName}»?`,
    text: isActive(j) ? 'Переклад зупиниться, а зроблене буде втрачено.' : 'Переклад буде втрачено.',
    confirmText: 'Видалити',
    danger: true,
  })
  if (!ok) return
  jobsError.value = ''
  try {
    await http.delete(`/subtitles/jobs/${j.id}`)
    if (openId.value === j.id) openId.value = null
    delete details.value[j.id]
    await loadJobs()
  } catch (e) {
    jobsError.value = apiError(e)
  }
}

async function clearFinished() {
  const list = jobs.value.filter((j) => !isActive(j))
  const ok = await askConfirm({
    title: `Прибрати завершені (${list.length})?`,
    text: 'Готові, зупинені й невдалі переклади буде видалено. Завантаж потрібні файли заздалегідь.',
    confirmText: 'Прибрати',
    danger: true,
  })
  if (!ok) return
  jobsError.value = ''
  try {
    for (const j of list) await http.delete(`/subtitles/jobs/${j.id}`)
    openId.value = null
    details.value = {}
  } catch (e) {
    jobsError.value = apiError(e)
  } finally {
    await loadJobs()
  }
}

// ---------- Результат: перегляд і завантаження ----------
const details = ref<Record<string, JobDetail>>({})
const openId = ref<string | null>(null)
const busyId = ref<string | null>(null)

async function fetchDetail(j: Job): Promise<JobDetail> {
  const { data } = await http.get<JobDetail>(`/subtitles/jobs/${j.id}`)
  return data
}

function toParsed(d: JobDetail): ParsedSubtitles {
  const cues = d.cues.map((c, id) => ({ id, head: c.head, text: c.text }))
  return {
    kind: d.kind,
    cues,
    translatable: cues.filter((c) => c.text.trim()).length,
    plainLines: d.plainLines,
    plainIndex: d.plainIndex,
  }
}

function toMap(d: JobDetail): Map<number, string> {
  return new Map(Object.entries(d.translations).map(([k, v]) => [Number(k), v]))
}

async function download(j: Job) {
  busyId.value = j.id
  jobsError.value = ''
  try {
    const d = await fetchDetail(j)
    const text = buildSubtitles(toParsed(d), toMap(d))
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = translatedFileName(j.fileName)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    jobsError.value = apiError(e)
  } finally {
    busyId.value = null
  }
}

async function togglePreview(j: Job) {
  if (openId.value === j.id) {
    openId.value = null
    return
  }
  jobsError.value = ''
  try {
    details.value[j.id] = await fetchDetail(j)
    openId.value = j.id
  } catch (e) {
    jobsError.value = apiError(e)
  }
}

const rows = computed(() => {
  const d = openId.value ? details.value[openId.value] : null
  if (!d) return []
  const failed = new Set(d.failedIds)
  return d.cues
    .map((c, id) => ({ c, id }))
    .filter(({ c }) => c.text.trim())
    .map(({ c, id }) => ({
      id,
      time: c.head.find((h) => h.includes('-->'))?.split('-->')[0].trim() ?? `${id + 1}`,
      source: c.text,
      translation: d.translations[id],
      failed: failed.has(id),
    }))
})

onMounted(async () => {
  await load()
  await loadJobs()
  ticker = setInterval(tick, 1000)
})

onBeforeUnmount(() => {
  if (ticker) clearInterval(ticker)
})
</script>

<template>
  <div class="page">
    <AppHeader />

    <main class="wrap">
      <div class="head">
        <div class="eyebrow">Переклад субтитрів</div>
        <h1>Субтитри українською</h1>
        <p class="sub">
          Кинь один або кілька файлів <b>.srt</b> чи <b>.txt</b> — Gemini перекладе їх за твоїм промптом
          у фоні. Таймкоди до моделі не потрапляють і лишаються такими, як у файлі.
        </p>
      </div>

      <p v-if="error" class="err">{{ error }}</p>
      <p v-if="config && !config.configured" class="warn">
        Ключ Gemini не налаштовано: додай <code>GEMINI_API_KEY</code> у <code>backend/.env</code>
        і перезапусти бекенд.
      </p>
      <p v-else-if="config && !config.allowed" class="warn">
        Переклад субтитрів недоступний для цього акаунта.
      </p>

      <!-- 1. Промпт -->
      <section class="card">
        <div class="card-head">
          <h2><span class="step">1</span> Промпт</h2>
          <span v-if="config" class="meta" :title="'Запасні моделі: ' + (config.models.slice(1).join(', ') || 'немає')">
            модель: {{ config.models[0] }}<template v-if="config.models.length > 1"> · запасних: {{ config.models.length - 1 }}</template>
          </span>
        </div>

        <div class="presets">
          <button
            v-for="p in presets"
            :key="p.id"
            class="chip"
            :class="{ on: p.id === selectedId }"
            :disabled="submitting"
            @click="pickPreset(p)"
          >{{ p.name }}</button>
          <button class="chip add" :class="{ on: !selectedId }" :disabled="submitting" @click="newPreset">
            + Новий пресет
          </button>
        </div>

        <div class="gen">
          <div class="gen-title">Згенерувати промпт під фільм або серіал</div>
          <form class="gen-row" @submit.prevent="generate">
            <input
              v-model="genTitle"
              class="field gen-name"
              maxlength="200"
              placeholder="Назва — напр. «Pluribus» або «Одні з нас»"
              :disabled="generating || submitting"
            />
            <input
              v-model="genLanguage"
              class="field gen-lang"
              list="subtitle-languages"
              maxlength="60"
              placeholder="мова оригіналу"
              aria-label="Мова оригіналу субтитрів"
              :disabled="generating || submitting"
            />
            <datalist id="subtitle-languages">
              <option v-for="l in LANGUAGES" :key="l" :value="l" />
            </datalist>
            <button
              class="btn btn-primary btn-sm"
              type="submit"
              :disabled="generating || submitting || !genTitle.trim() || genLanguage.trim().length < 2 || !config?.configured || !config?.allowed"
            >{{ generating ? 'Генерую…' : 'Згенерувати' }}</button>
            <button class="btn btn-ghost btn-sm" type="button" :disabled="generating || submitting" @click="pasteOwn">
              Вставити свій
            </button>
          </form>
          <p v-if="genError" class="err">{{ genError }}</p>
        </div>

        <input
          v-model="presetName"
          class="field"
          maxlength="120"
          placeholder="Назва пресета — напр. «Ліхтарі (з польської)»"
          :disabled="submitting"
        />
        <textarea
          ref="promptEl"
          v-model="prompt"
          class="field prompt"
          spellcheck="false"
          maxlength="20000"
          placeholder="Текст промпту: згенеруй його вище або встав свій"
          :disabled="submitting || generating"
        ></textarea>

        <p v-if="hasPlaceholders" class="hint">
          У промпті лишилися незаповнені місця в [квадратних дужках] — заміни їх даними серіалу.
        </p>

        <div class="row">
          <button
            class="btn btn-primary btn-sm"
            :disabled="savingPreset || submitting || !prompt.trim() || (!!selected && !dirty)"
            @click="savePreset(false)"
          >{{ selected ? 'Зберегти зміни' : 'Зберегти пресет' }}</button>
          <button
            v-if="selected"
            class="btn btn-ghost btn-sm"
            :disabled="savingPreset || submitting"
            @click="savePreset(true)"
          >Зберегти як новий</button>
          <button
            v-if="selected"
            class="btn btn-ghost btn-sm danger"
            :disabled="savingPreset || submitting"
            @click="removePreset"
          >Видалити</button>
          <span v-if="presetNote" class="note">{{ presetNote }}</span>
          <span v-else-if="dirty" class="note">Є незбережені зміни — переклад візьме текст із поля.</span>
        </div>
      </section>

      <!-- 2. Файли -->
      <section class="card">
        <div class="card-head">
          <h2><span class="step">2</span> Файли субтитрів</h2>
        </div>

        <div
          class="drop"
          :class="{ over: dragOver, small: staged.length > 0 }"
          role="button"
          tabindex="0"
          @click="fileInput?.click()"
          @keydown.enter.prevent="fileInput?.click()"
          @keydown.space.prevent="fileInput?.click()"
          @dragover.prevent="dragOver = true"
          @dragleave.prevent="dragOver = false"
          @drop.prevent="onDrop"
        >
          <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></g></svg>
          <div class="drop-title">
            {{ staged.length ? 'Додати ще файли' : 'Перетягни сюди файли .srt або .txt' }}
          </div>
          <div class="drop-sub">можна кілька одразу · або натисни, щоб вибрати</div>
        </div>
        <input ref="fileInput" type="file" accept=".srt,.txt" multiple hidden @change="onPick" />

        <p v-for="(e, i) in fileErrors" :key="i" class="err">{{ e }}</p>

        <div v-if="staged.length" class="staged">
          <div v-for="f in staged" :key="f.key" class="file">
            <div class="file-top">
              <div class="file-name">{{ f.name }}</div>
              <button class="icon-btn del" title="Прибрати файл" :disabled="submitting" @click="unstage(f.key)">
                <svg viewBox="0 0 24 24" width="16" height="16"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></g></svg>
              </button>
            </div>
            <div class="file-meta">
              <span>{{ f.parsed.kind === 'srt' ? 'SRT із таймкодами' : 'текст без таймкодів' }}</span>
              <span>реплік: {{ f.parsed.translatable }}</span>
              <label class="enc">
                кодування
                <select v-model="f.encoding" class="field" :disabled="submitting" @change="reparse(f)">
                  <option v-for="e in ENCODINGS" :key="e.value" :value="e.value">{{ e.label }}</option>
                </select>
              </label>
            </div>
            <div class="sample-line" title="Перша репліка — якщо літери «поламані», зміни кодування">
              {{ sampleOf(f) }}
            </div>
          </div>
        </div>

        <div v-if="staged.length" class="row">
          <button class="btn btn-primary" :disabled="!canSubmit" @click="submit">
            {{ submitting ? 'Надсилаю…' : staged.length > 1 ? `Перекласти файли (${staged.length})` : 'Перекласти українською' }}
          </button>
          <span v-if="!prompt.trim()" class="note">Спершу заповни промпт.</span>
          <span v-else class="note">Переклад піде на сервері — сторінку можна буде закрити.</span>
        </div>
        <p v-if="submitError" class="err">{{ submitError }}</p>
      </section>

      <!-- 3. Переклади -->
      <section v-if="jobs.length || jobsError" class="card">
        <div class="card-head">
          <h2><span class="step">3</span> Переклади</h2>
          <button v-if="hasFinished" class="btn btn-ghost btn-sm" @click="clearFinished">
            Прибрати завершені
          </button>
        </div>

        <p v-if="hasActive && !waitingJob" class="note">
          Переклад іде на сервері. Сторінку можна закрити й повернутися пізніше — усе продовжиться саме.
        </p>
        <p v-if="waitingJob" class="warn" aria-live="polite">
          {{ waitText(waitingJob) }} Сторінку можна закрити.
        </p>
        <p v-if="jobsError" class="err">{{ jobsError }}</p>

        <div class="jobs">
          <div v-for="j in jobs" :key="j.id" class="job" :class="'st-' + j.status">
            <div class="job-top">
              <div class="job-name">
                {{ j.fileName }}
                <span v-if="j.presetName" class="job-preset">{{ j.presetName }}</span>
              </div>
              <span class="badge">{{ statusLabel(j) }}</span>
            </div>

            <div class="bar"><div class="bar-in" :style="{ width: percent(j) + '%' }"></div></div>
            <div class="progress-text">
              <span>{{ j.done }} / {{ j.total }} реплік · {{ percent(j) }}%</span>
            </div>
            <p v-if="statusNote(j)" class="job-note">{{ statusNote(j) }}</p>

            <div class="row">
              <button
                v-if="j.status === 'done'"
                class="btn btn-primary btn-sm"
                :disabled="busyId === j.id"
                @click="download(j)"
              >Завантажити</button>
              <button
                v-if="(j.status === 'failed' || j.status === 'cancelled') && j.done > 0"
                class="btn btn-sm"
                :disabled="busyId === j.id"
                @click="download(j)"
              >Завантажити як є</button>
              <button
                v-if="j.status === 'failed' || j.status === 'cancelled'"
                class="btn btn-primary btn-sm"
                @click="jobAction(j, 'resume')"
              >Продовжити</button>
              <button
                v-if="j.status === 'done' && j.failedIds.length"
                class="btn btn-sm"
                @click="jobAction(j, 'resume')"
              >Доперекласти</button>
              <button v-if="j.done > 0" class="btn btn-ghost btn-sm" @click="togglePreview(j)">
                {{ openId === j.id ? 'Сховати' : 'Переглянути' }}
              </button>
              <button v-if="isActive(j)" class="btn btn-ghost btn-sm" @click="jobAction(j, 'cancel')">
                Зупинити
              </button>
              <button class="btn btn-ghost btn-sm danger" @click="removeJob(j)">Видалити</button>
            </div>

            <div v-if="openId === j.id" class="pairs">
              <div v-for="r in rows" :key="r.id" class="pair" :class="{ failed: r.failed, todo: r.translation === undefined }">
                <div class="pair-time">{{ r.time }}</div>
                <div class="pair-src">{{ r.source }}</div>
                <div class="pair-dst">{{ r.translation ?? '— ще не перекладено —' }}</div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; }
.wrap { max-width: 980px; margin: 0 auto; padding: 40px 32px 80px; display: flex; flex-direction: column; gap: 22px; }
.head h1 {
  font-size: 30px; margin-top: 8px; font-weight: 700;
  color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4);
}
.sub { margin-top: 10px; font-size: 14px; color: var(--ink-muted); line-height: 1.55; max-width: 640px; }
.sub b { color: var(--ink-dim); }

.card {
  display: flex; flex-direction: column; gap: 14px;
  padding: 22px;
  border: 1.5px solid var(--line-soft); border-radius: 14px;
  background: linear-gradient(180deg, rgba(24, 17, 48, 0.85) 0%, rgba(13, 8, 28, 0.9) 100%);
  box-shadow: 0 0 30px -12px var(--accent-3), 0 16px 40px rgba(0, 0, 0, 0.45);
}
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.card-head h2 { font-size: 17px; font-weight: 700; display: flex; align-items: center; gap: 10px; }
.step {
  width: 26px; height: 26px; flex: 0 0 26px;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 13px; font-weight: 800;
  border: 1.5px solid var(--accent); border-radius: 50%; color: var(--accent);
  box-shadow: 0 0 10px rgba(255, 45, 149, 0.4);
}
.meta { font-size: 12px; color: var(--ink-faint); letter-spacing: 0.04em; }

.presets { display: flex; flex-wrap: wrap; gap: 8px; }
.chip {
  padding: 7px 13px; font-size: 13px; font-weight: 600; font-family: inherit;
  border: 1.5px solid var(--line-soft); border-radius: 999px;
  background: rgba(255, 255, 255, 0.02); color: var(--ink-dim);
  cursor: pointer; transition: border-color 0.18s, color 0.18s, box-shadow 0.18s, background 0.18s;
}
.chip:hover:not(:disabled) { border-color: var(--accent-2); color: var(--accent-2); }
.chip.on {
  border-color: var(--accent); color: var(--accent);
  background: rgba(255, 45, 149, 0.1); box-shadow: 0 0 12px rgba(255, 45, 149, 0.3);
}
.chip.add { border-style: dashed; color: var(--ink-muted); }
.chip:disabled { opacity: 0.45; cursor: not-allowed; }

.gen {
  display: flex; flex-direction: column; gap: 10px;
  padding: 14px; border: 1px dashed var(--line); border-radius: 12px;
  background: rgba(34, 224, 255, 0.04);
}
.gen-title { font-size: 12px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: var(--ink-dim); }
.gen-row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
.gen-name { flex: 1 1 260px; width: auto; }
.gen-lang { flex: 0 1 170px; width: auto; }

.prompt {
  min-height: 300px; resize: vertical;
  font-size: 13px; line-height: 1.55;
  font-family: ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
}

.row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.note { font-size: 13px; color: var(--ink-muted); }
.hint { font-size: 13px; color: var(--accent-5); }
.btn.danger:hover:not(:disabled) {
  border-color: var(--danger); color: var(--danger); box-shadow: 0 0 14px -2px var(--danger);
}

.drop {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  min-height: 190px; padding: 26px; text-align: center;
  border: 2px dashed var(--line); border-radius: 14px;
  background: rgba(10, 5, 24, 0.5); color: var(--ink-muted);
  cursor: pointer; outline: none;
  transition: border-color 0.18s, color 0.18s, box-shadow 0.18s, background 0.18s;
}
.drop:hover, .drop:focus-visible, .drop.over {
  border-color: var(--accent-2); color: var(--accent-2);
  background: rgba(34, 224, 255, 0.06);
  box-shadow: 0 0 22px rgba(34, 224, 255, 0.22), 0 0 30px rgba(34, 224, 255, 0.08) inset;
}
.drop.small { min-height: 0; padding: 16px; flex-direction: row; gap: 14px; text-align: left; }
.drop.small svg { width: 24px; height: 24px; flex: 0 0 24px; }
.drop-title { font-size: 16px; font-weight: 700; color: var(--ink); }
.drop-sub { font-size: 13px; }

.file {
  display: flex; flex-direction: column; gap: 12px;
  padding: 16px; border: 1.5px solid var(--line-soft); border-radius: 12px;
  background: rgba(10, 5, 24, 0.5);
}
.file-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.file-name { font-size: 15px; font-weight: 700; word-break: break-all; }
.file-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; font-size: 13px; color: var(--ink-muted); }
.enc { display: inline-flex; align-items: center; gap: 8px; }
.enc select { width: auto; padding: 6px 10px; font-size: 13px; }
.sample-line { font-size: 13px; color: var(--ink-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.staged { display: flex; flex-direction: column; gap: 10px; }
.icon-btn {
  width: 32px; height: 32px; flex: 0 0 32px;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--line-soft); border-radius: 8px;
  background: rgba(255, 255, 255, 0.02); color: var(--ink-muted);
  cursor: pointer; transition: border-color 0.18s, color 0.18s, box-shadow 0.18s;
}
.icon-btn.del:hover:not(:disabled) { border-color: var(--danger); color: var(--danger); box-shadow: 0 0 12px -2px var(--danger); }
.icon-btn:disabled { opacity: 0.4; cursor: not-allowed; }

.jobs { display: flex; flex-direction: column; gap: 12px; }
.job {
  display: flex; flex-direction: column; gap: 10px;
  padding: 16px; border: 1.5px solid var(--line-soft); border-radius: 12px;
  background: rgba(10, 5, 24, 0.5);
}
.job-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.job-name { font-size: 15px; font-weight: 700; word-break: break-all; }
.job-preset { display: block; margin-top: 2px; font-size: 12px; font-weight: 500; color: var(--ink-faint); word-break: normal; }
.badge {
  flex: 0 0 auto; padding: 4px 11px; font-size: 11px; font-weight: 700;
  letter-spacing: 0.1em; text-transform: uppercase; white-space: nowrap;
  border: 1px solid var(--line); border-radius: 999px; color: var(--ink-dim);
}
.st-running .badge { border-color: var(--accent-2); color: var(--accent-2); box-shadow: 0 0 10px rgba(34, 224, 255, 0.3); }
.st-waiting .badge { border-color: var(--accent-5); color: var(--accent-5); }
.st-done .badge { border-color: var(--accent-4); color: var(--accent-4); }
.st-failed .badge { border-color: var(--danger); color: var(--danger); }
.job-note { font-size: 13px; line-height: 1.5; color: var(--ink-muted); }
.st-waiting .job-note { color: var(--accent-5); }
.st-failed .job-note { color: var(--danger); }
.st-done .bar-in { background: var(--accent-4); box-shadow: 0 0 12px rgba(57, 255, 168, 0.4); }
.st-cancelled .bar-in, .st-failed .bar-in, .st-queued .bar-in { background: var(--ink-faint); box-shadow: none; }
.bar { height: 10px; border-radius: 999px; background: rgba(255, 255, 255, 0.06); overflow: hidden; }
.bar-in {
  height: 100%; border-radius: 999px;
  background: linear-gradient(90deg, #22e0ff 0%, #a35bff 55%, #ff2d95 100%);
  box-shadow: 0 0 14px rgba(34, 224, 255, 0.5);
  transition: width 0.4s ease;
}
.progress-text { display: flex; justify-content: space-between; margin-top: -4px; gap: 14px; flex-wrap: wrap; font-size: 13px; color: var(--ink-muted); }

.pairs {
  max-height: 520px; overflow-y: auto;
  border: 1px solid var(--line-soft); border-radius: 12px;
}
.pair {
  display: grid; grid-template-columns: 96px 1fr 1fr; gap: 14px;
  padding: 9px 14px; font-size: 13px; line-height: 1.45;
  border-bottom: 1px solid rgba(140, 100, 255, 0.12);
}
.pair:last-child { border-bottom: none; }
.pair-time { color: var(--ink-faint); font-variant-numeric: tabular-nums; font-size: 12px; padding-top: 1px; }
.pair-src { color: var(--ink-muted); white-space: pre-line; }
.pair-dst { color: var(--ink); white-space: pre-line; }
.pair.failed { background: rgba(255, 77, 109, 0.1); }
.pair.todo .pair-dst { color: var(--ink-faint); font-style: italic; }
.pair.failed .pair-dst { color: var(--danger); }

.err { color: var(--danger); font-size: 14px; }
.warn {
  font-size: 14px; line-height: 1.5; color: var(--accent-5);
  padding: 12px 14px; border: 1px solid rgba(255, 122, 69, 0.4); border-radius: 10px;
  background: rgba(255, 122, 69, 0.08);
}
.warn code { font-size: 13px; color: var(--ink); }

@media (max-width: 720px) {
  .wrap { padding: 24px 16px 60px; }
  .card { padding: 16px; }
  .pair { grid-template-columns: 1fr; gap: 4px; }
  .prompt { min-height: 240px; }
}
</style>
