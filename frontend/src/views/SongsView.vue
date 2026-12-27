<script setup lang="ts">
// Сторінка «Пісні»: заливка нового тексту з JSON-файлу і список пісень.
// Сам текст із підсвіченими словами — SongView.vue.
// Дизайн — design/Кінолесо · Пісні.html («Список пісень»).
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { http, apiError } from '../api/http'
import { askConfirm } from '../lib/confirm'
import AppHeader from '../components/AppHeader.vue'
import { countFileLines, plural, readLyricsFile, type Song, type SongSummary } from '../lib/songs'
import '../cards.css'

const router = useRouter()

const songs = ref<SongSummary[]>([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  error.value = ''
  try {
    songs.value = (await http.get<SongSummary[]>('/songs')).data
  } catch (e) {
    error.value = apiError(e)
  } finally {
    loading.value = false
  }
}

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('uk', { day: 'numeric', month: 'short' })

// ---------- Нова пісня ----------

const title = ref('')
const artist = ref('')
const fileName = ref('')
const lines = ref<unknown[] | null>(null)
const formError = ref('')
const saving = ref(false)

const lineCount = computed(() => countFileLines(lines.value ?? []))
const canSave = computed(() => !!title.value.trim() && !!lines.value && !saving.value)

async function pickFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  formError.value = ''
  const parsed = readLyricsFile(await file.text())
  if (!parsed) {
    lines.value = null
    fileName.value = ''
    formError.value = 'Не вдалося прочитати файл: у ньому має бути JSON зі списком куплетів. Звірся з прикладом.'
    return
  }
  lines.value = parsed
  fileName.value = file.name
  // Назву підказуємо з імені файлу, якщо її ще не вписали.
  if (!title.value.trim()) title.value = file.name.replace(/\.json$/i, '').replace(/[_]+/g, ' ').trim()
}

async function submit() {
  if (!canSave.value) return
  saving.value = true
  formError.value = ''
  try {
    const { data } = await http.post<Song>('/songs', {
      title: title.value.trim(),
      artist: artist.value.trim() || undefined,
      lines: lines.value,
    })
    await router.push({ name: 'song', params: { id: data.id }, query: { edit: '1' } })
  } catch (e) {
    formError.value = apiError(e)
  } finally {
    saving.value = false
  }
}

// ---------- Видалення ----------

const removingId = ref<string | null>(null)

async function remove(song: SongSummary) {
  const ok = await askConfirm({
    title: `Видалити пісню «${song.title}»?`,
    text: 'Текст і підсвічення зникнуть. Картки зі словами лишаться в пулі.',
    confirmText: 'Видалити',
    danger: true,
  })
  if (!ok) return
  removingId.value = song.id
  try {
    await http.delete(`/songs/${song.id}`)
    songs.value = songs.value.filter((s) => s.id !== song.id)
  } catch (e) {
    error.value = apiError(e)
  } finally {
    removingId.value = null
  }
}

onMounted(load)
</script>

<template>
  <div class="page">
    <AppHeader />

    <main class="wrap cards-ui">
      <div class="head">
        <p class="eyebrow">Англійська з піснями</p>
        <h1>Пісні</h1>
        <p class="sub">Читай текст поруч із перекладом і додавай незнайомі слова в картки просто з рядка.</p>
      </div>

      <form class="card upload" @submit.prevent="submit">
        <h2>Нова пісня</h2>
        <div class="upload-grid">
          <div class="upload-form">
            <div class="upload-two">
              <label class="lbl">
                <span>Назва</span>
                <input v-model="title" class="field" maxlength="150" placeholder="напр. Paper Lanterns" autocomplete="off" />
              </label>
              <label class="lbl">
                <span>Виконавець</span>
                <input v-model="artist" class="field" maxlength="150" placeholder="напр. Nightline Ferry" autocomplete="off" />
              </label>
            </div>
            <div class="drop" :class="{ full: lines }">
              <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M12 18v-6M9 14.5l3-3 3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
              <div v-if="lines">
                <b>{{ fileName }}</b>
                <span>{{ plural(lineCount, 'рядок', 'рядки', 'рядків') }}. Натисни, щоб замінити</span>
              </div>
              <div v-else>
                <b>Вибери файл із текстом</b>
                <span>JSON, один файл — одна пісня</span>
              </div>
              <input type="file" accept=".json,application/json" aria-label="Файл із текстом пісні, JSON" @change="pickFile" />
            </div>
            <p v-if="formError" class="err" role="alert">{{ formError }}</p>
            <div><button type="submit" class="btn btn-primary" :disabled="!canSave">{{ saving ? 'Додаю…' : 'Додати пісню' }}</button></div>
          </div>
          <div class="aside anat">
            <h3>Що має бути у файлі</h3>
            <dl>
              <div><dt>Куплети</dt><dd>кожен зі своєю назвою</dd></div>
              <div><dt>Рядки</dt><dd>оригінал і переклад парою</dd></div>
              <div><dt>Виконавці куплету</dt><dd>якщо співає не одна людина; можна пропустити</dd></div>
            </dl>
            <a class="example" href="/song.example.json" download="song.example.json">Приклад файлу</a>
          </div>
        </div>
      </form>

      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <p v-if="loading" class="note">Завантаження…</p>

      <template v-else-if="songs.length">
        <div class="list-head"><h2>Мої пісні</h2><span>{{ songs.length }}</span></div>
        <ol class="songs">
          <li v-for="(s, i) in songs" :key="s.id" class="song" :class="{ off: removingId === s.id }">
            <span class="song-n" aria-hidden="true" :style="{ color: `var(--neon-${i % 6})` }">{{ i + 1 }}</span>
            <div class="song-t">
              <router-link :to="{ name: 'song', params: { id: s.id } }" lang="en">{{ s.title }}</router-link>
              <p v-if="s.artist">{{ s.artist }}</p>
            </div>
            <span class="song-m">{{ s.wordCount ? `${plural(s.wordCount, 'слово', 'слова', 'слів')} у картках` : 'без вибраних слів' }}</span>
            <span class="song-m wide">{{ shortDate(s.createdAt) }}</span>
            <button type="button" class="icon-btn del" :aria-label="`Видалити «${s.title}»`" title="Видалити" @click="remove(s)">
              <svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /></svg>
            </button>
          </li>
        </ol>
      </template>

      <div v-else-if="!error" class="empty">
        <div class="ghost-pair" aria-hidden="true">
          <div><i style="width: 78%" /><i style="width: 60%" /></div>
          <div><i class="lit" style="width: 92%" /><i style="width: 70%" /></div>
          <div><i style="width: 64%" /><i style="width: 48%" /></div>
        </div>
        <b>Тут будуть твої пісні</b>
        <p>Залий перший файл у формі вище, і текст із перекладом відкриється для читання.</p>
      </div>
    </main>
  </div>
</template>

<style scoped>
.page { min-height: 100vh; }
.wrap { max-width: 980px; margin: 0 auto; padding: 40px 32px 72px; display: flex; flex-direction: column; gap: 22px; }
.head h1 { font-size: 30px; margin-top: 8px; color: var(--accent-2); text-shadow: 0 0 18px rgba(34, 224, 255, 0.4); }
.sub { margin-top: 10px; font-size: 14px; color: var(--ink-dim); line-height: 1.55; max-width: 620px; text-wrap: balance; }

/* Форма заливки: поля й файл ліворуч, пояснення про файл праворуч */
.card.upload { gap: 20px; }
.upload-grid { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 22px; }
.upload-form { display: flex; flex-direction: column; gap: 14px; }
.upload-two { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
/* Поле файлу: пунктир, доки файлу немає; рожева рамка, коли вибрано */
.drop {
  position: relative; display: flex; align-items: center; gap: 14px; padding: 18px;
  border: 1.5px dashed var(--line); border-radius: 12px; background: rgba(10, 5, 24, 0.4); cursor: pointer;
  transition: border-color 0.18s, box-shadow 0.18s;
}
.drop:hover, .drop:focus-within { border-color: var(--accent-2); box-shadow: 0 0 16px rgba(34, 224, 255, 0.2); }
.drop input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.drop svg { flex: 0 0 auto; color: var(--accent-2); }
.drop b { display: block; font-size: 14px; font-weight: 700; overflow-wrap: anywhere; }
.drop > div > span { display: block; margin-top: 3px; font-size: 13px; color: var(--ink-muted); }
.drop.full { border-style: solid; border-color: var(--accent); background: rgba(255, 45, 149, 0.07); }
.drop.full svg { color: var(--accent); }
.aside { display: flex; flex-direction: column; border: 1px dashed var(--line); border-radius: 12px; background: rgba(34, 224, 255, 0.04); }
.anat { gap: 12px; padding: 16px 18px; justify-content: center; }
.anat h3 { font-size: 13px; font-weight: 700; }
.anat dl { display: flex; flex-direction: column; gap: 9px; font-size: 13px; line-height: 1.45; }
.anat dt { font-weight: 600; color: var(--ink); }
.anat dd { color: var(--ink-muted); }
.example { align-self: flex-start; font-size: 13px; color: var(--accent-2); text-decoration: underline; text-underline-offset: 3px; }

/* Список: увесь рядок веде до тексту, номер бере колір із палітри --neon-0…5 */
.list-head { display: flex; align-items: baseline; gap: 12px; margin-top: 18px; }
.list-head h2 { font-size: 20px; font-weight: 700; }
.list-head span { font-size: 14px; color: var(--ink-muted); }
.songs { list-style: none; display: flex; flex-direction: column; }
.song { position: relative; display: flex; align-items: center; gap: 20px; padding: 16px 14px; margin: 0 -14px; border-radius: 12px; transition: background 0.18s, opacity 0.18s; }
.song + .song { box-shadow: 0 -1px 0 rgba(140, 100, 255, 0.16); }
.song:hover { background: rgba(255, 45, 149, 0.08); }
.song.off { opacity: 0.4; pointer-events: none; }
.song-n { flex: 0 0 40px; font-size: 26px; font-weight: 800; font-variant-numeric: tabular-nums; text-align: right; }
.song-t { flex: 1; min-width: 0; }
.song-t a { font-size: 19px; font-weight: 700; line-height: 1.3; text-decoration: none; overflow-wrap: anywhere; transition: color 0.18s; }
.song-t a::after { content: ''; position: absolute; inset: 0; border-radius: 12px; }
.song-t a:focus-visible { outline: none; }
.song-t a:focus-visible::after { outline: 2px solid var(--accent-2); }
.song:hover .song-t a { color: var(--accent); text-shadow: 0 0 14px rgba(255, 45, 149, 0.45); }
.song-t p { margin-top: 3px; font-size: 14px; color: var(--ink-dim); }
.song-m { font-size: 13px; color: var(--ink-muted); white-space: nowrap; }
.song .icon-btn { position: relative; z-index: 1; }

/* Порожній стан: «рядки» тексту з одним підсвіченим словом */
.empty { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding: 44px 20px 52px; }
.empty b { margin-top: 20px; font-size: 18px; }
.empty p { font-size: 15px; line-height: 1.55; color: var(--ink-muted); max-width: 400px; }
.ghost-pair { width: min(420px, 100%); display: flex; flex-direction: column; gap: 14px; }
.ghost-pair i { display: block; height: 9px; border-radius: 999px; margin: 0 auto; background: rgba(163, 91, 255, 0.42); }
.ghost-pair i + i { height: 6px; margin-top: 7px; background: rgba(163, 91, 255, 0.2); }
.ghost-pair i.lit { background: linear-gradient(90deg, rgba(163, 91, 255, 0.42) 0 38%, var(--accent-2) 38% 62%, rgba(163, 91, 255, 0.42) 62%); }

@media (max-width: 720px) {
  .wrap { padding: 24px 16px 48px; gap: 18px; }
  .upload-grid, .upload-two { grid-template-columns: minmax(0, 1fr); }
  .card.upload { padding: 18px; }
  .song { display: grid; grid-template-columns: 22px minmax(0, 1fr) 44px; gap: 0 14px; }
  .song-n { grid-row: 1 / 3; font-size: 21px; }
  .song .icon-btn { grid-column: 3; grid-row: 1 / 3; }
  .song-t a { font-size: 17px; }
  .song-m { grid-column: 2; grid-row: 2; margin-top: 3px; }
  .song-m.wide { display: none; }
}
</style>
