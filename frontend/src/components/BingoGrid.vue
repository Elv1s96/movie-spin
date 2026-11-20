<script setup lang="ts">
// Табличка бінго (макет: design/bingo/components/Grid.dc.html).
// Квадратна, тягнеться на всю ширину батька; розмір клітинки міряємо через
// ResizeObserver — від нього залежать відступи, шрифт і рамка виграшу.
//
// cells === null — заглушка з пунктирних клітинок (табличку ще не сформовано).
// locked — неінтерактивний приклад (сторінка створення): прихований від
// скрінрідерів і без фокусу.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { findCompletedLines } from '../lib/bingo-lines'
import { fitCellText, SMALL_CELL } from '../lib/bingo-fit'
import { freeIndex } from '../lib/bingo-card'

const props = withDefaults(
  defineProps<{
    size: number
    cells: (string | null)[] | null
    marked?: number[]
    freeCenter?: boolean
    locked?: boolean
  }>(),
  { marked: () => [], freeCenter: false, locked: false },
)

const emit = defineEmits<{ toggle: [index: number] }>()

const root = ref<HTMLElement | null>(null)
const px = ref(640)
let observer: ResizeObserver | null = null

onMounted(() => {
  if (!root.value) return
  px.value = root.value.clientWidth || px.value
  observer = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width
    if (w) px.value = w
  })
  observer.observe(root.value)
})
onBeforeUnmount(() => observer?.disconnect())

const n = computed(() => props.size)
// Проміжки — як у макеті: великі таблички просторіші, на телефоні щільніше.
const gap = computed(() => (px.value >= 500 ? 10 : px.value >= 400 ? 8 : n.value >= 5 ? 4 : 6))
const cell = computed(() => (px.value - gap.value * (n.value - 1)) / n.value)
const small = computed(() => cell.value < SMALL_CELL)
const blank = computed(() => props.cells === null)

const free = computed(() => (blank.value ? null : freeIndex(n.value, props.freeCenter)))
const markedSet = computed(() => new Set(props.marked))
const lines = computed(() =>
  blank.value ? [] : findCompletedLines(n.value, props.marked, free.value),
)
const winSet = computed(() => new Set(lines.value.flatMap((l) => l.cells)))

interface CellView {
  i: number
  kind: 'blank' | 'free' | 'btn'
  text: string
  on: boolean
  win: boolean
  style: Record<string, string>
}

const cellViews = computed<CellView[]>(() => {
  const out: CellView[] = []
  for (let i = 0; i < n.value * n.value; i++) {
    if (blank.value) {
      out.push({ i, kind: 'blank', text: '', on: false, win: false, style: {} })
      continue
    }
    if (i === free.value) {
      out.push({ i, kind: 'free', text: '', on: true, win: winSet.value.has(i), style: {} })
      continue
    }
    const text = props.cells?.[i] ?? ''
    const ft = fitCellText(cell.value, text)
    out.push({
      i,
      kind: 'btn',
      text,
      on: markedSet.value.has(i),
      win: winSet.value.has(i),
      style: {
        padding: `${ft.pad}px`,
        '--fs': `${ft.fontSize}px`,
        '--lines': String(ft.lines),
        '--fw': String(ft.weight),
      },
    })
  }
  return out
})

// Рамки навколо заповнених рядків/стовпців і світні точки для діагоналей.
const frames = computed(() => {
  const step = cell.value + gap.value
  const o = small.value ? 3 : 6
  const size = px.value
  const out: { key: string; cls: string; style: Record<string, string> }[] = []
  for (const L of lines.value) {
    if (L.kind === 'row') {
      out.push({
        key: `r${L.index}`,
        cls: 'frame',
        style: { left: `${-o}px`, top: `${L.index * step - o}px`, width: `${size + o * 2}px`, height: `${cell.value + o * 2}px` },
      })
    } else if (L.kind === 'col') {
      out.push({
        key: `c${L.index}`,
        cls: 'frame',
        style: { top: `${-o}px`, left: `${L.index * step - o}px`, height: `${size + o * 2}px`, width: `${cell.value + o * 2}px` },
      })
    } else {
      const D = Math.max(10, gap.value + 6)
      for (let j = 0; j < n.value - 1; j++) {
        const cx = (j + 1) * step - gap.value / 2
        const x = L.kind === 'diag' ? cx : size - cx
        out.push({
          key: `${L.kind}${j}`,
          cls: 'dot',
          style: { left: `${x - D / 2}px`, top: `${cx - D / 2}px`, width: `${D}px`, height: `${D}px` },
        })
      }
    }
  }
  return out
})

// ── Клавіатура: стрілки переводять фокус між клітинками ────────────────────
const buttons = ref<Record<number, HTMLButtonElement>>({})
function setBtn(i: number, el: unknown) {
  if (el) buttons.value[i] = el as HTMLButtonElement
  else delete buttons.value[i]
}

function onKey(e: KeyboardEvent, i: number) {
  const d: Record<string, [number, number]> = {
    ArrowLeft: [0, -1],
    ArrowRight: [0, 1],
    ArrowUp: [-1, 0],
    ArrowDown: [1, 0],
  }
  const dir = d[e.key]
  if (!dir) return
  e.preventDefault()
  let r = Math.floor(i / n.value)
  let c = i % n.value
  // Вільна клітинка — не кнопка, її перестрибуємо.
  for (;;) {
    r += dir[0]
    c += dir[1]
    if (r < 0 || c < 0 || r >= n.value || c >= n.value) return
    const btn = buttons.value[r * n.value + c]
    if (btn) {
      btn.focus()
      return
    }
  }
}

function toggle(i: number) {
  if (!props.locked) emit('toggle', i)
}
</script>

<template>
  <div
    ref="root"
    class="bingo-grid"
    lang="uk"
    :class="{ small, locked }"
    :aria-hidden="locked ? 'true' : undefined"
    :style="{ '--gap': `${gap}px`, '--n': String(n) }"
  >
    <div class="cells" role="group" :aria-label="locked ? undefined : 'Табличка бінго'">
      <template v-for="c in cellViews" :key="c.i">
        <div v-if="c.kind === 'blank'" class="cell cell-blank" />
        <div
          v-else-if="c.kind === 'free'"
          class="cell cell-free"
          :class="{ win: c.win }"
          role="img"
          aria-label="Вільна клітинка — зараховується автоматично"
        >
          <svg aria-hidden="true" class="star" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
            <path d="M12 2.8l2.75 5.9 6.45.75-4.78 4.4 1.27 6.37L12 17.05l-5.69 3.17 1.27-6.37L2.8 9.45l6.45-.75z" />
          </svg>
          <span class="free-label">Вільна</span>
        </div>
        <button
          v-else
          :ref="(el) => setBtn(c.i, el)"
          type="button"
          class="cell cell-btn"
          :class="{ marked: c.on && !c.win, win: c.on && c.win }"
          :style="c.style"
          :aria-pressed="c.on ? 'true' : 'false'"
          :tabindex="locked ? -1 : 0"
          @click="toggle(c.i)"
          @keydown="onKey($event, c.i)"
        >
          <template v-if="c.on">
            <span aria-hidden="true" class="stroke" />
            <span aria-hidden="true" class="badge">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 12.5l4.5 4.5L19 7.5" />
              </svg>
            </span>
          </template>
          <span class="text">{{ c.text }}</span>
        </button>
      </template>
    </div>
    <div v-for="f in frames" :key="f.key" aria-hidden="true" :class="f.cls" :style="f.style" />
  </div>
</template>

<style scoped>
.bingo-grid {
  position: relative;
  width: 100%;
  aspect-ratio: 1 / 1;
  color: var(--ink);
  --r: 12px;
  --badge: 22px;
  --badge-at: 7px;
  --chk: 13px;
}
.bingo-grid.small { --r: 8px; --badge: 14px; --badge-at: 3px; --chk: 9px; }

.cells {
  display: grid;
  grid-template-columns: repeat(var(--n), minmax(0, 1fr));
  grid-template-rows: repeat(var(--n), minmax(0, 1fr));
  gap: var(--gap);
  width: 100%;
  height: 100%;
}

.cell {
  position: relative;
  width: 100%; height: 100%;
  min-width: 0; min-height: 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  text-align: center;
  border-radius: var(--r);
  font-family: inherit;
  color: var(--ink);
  overflow: hidden;
  margin: 0;
  transition: border-color 0.18s, box-shadow 0.18s, transform 0.12s, background 0.18s;
}

.cell-blank {
  border: 1.5px dashed var(--line-soft);
  background: rgba(255, 255, 255, 0.015);
}

.cell-free {
  gap: 6px;
  color: var(--accent-2);
  border: 1.5px dashed var(--accent-2);
  background: radial-gradient(circle at 50% 40%, rgba(34, 224, 255, 0.22) 0%, rgba(163, 91, 255, 0.16) 55%, rgba(21, 16, 43, 0.95) 100%);
  box-shadow: inset 0 0 16px rgba(34, 224, 255, 0.28);
  cursor: default;
}
.cell-free.win {
  color: var(--accent-4);
  border-color: var(--accent-4);
  background: radial-gradient(circle at 50% 40%, rgba(57, 255, 168, 0.22) 0%, rgba(163, 91, 255, 0.16) 55%, rgba(21, 16, 43, 0.95) 100%);
  box-shadow: inset 0 0 16px rgba(57, 255, 168, 0.28), 0 0 16px rgba(57, 255, 168, 0.45);
}
.small .cell-free { gap: 2px; }
.star { width: 34px; height: 34px; filter: drop-shadow(0 0 6px currentColor); }
.small .star { width: 18px; height: 18px; }
.free-label {
  font-size: 11px; font-weight: 800; letter-spacing: 0.18em; text-transform: uppercase;
  text-shadow: 0 0 8px currentColor;
}
.small .free-label { font-size: 7.5px; }

.cell-btn {
  cursor: pointer;
  border: 1.5px solid var(--line);
  background: linear-gradient(180deg, rgba(28, 21, 64, 0.95) 0%, rgba(21, 16, 43, 0.97) 100%);
  box-shadow: 0 0 22px -14px var(--accent-3), 0 6px 16px rgba(0, 0, 0, 0.35);
}
.cell-btn.marked {
  border: 2px solid var(--accent);
  background: linear-gradient(180deg, rgba(255, 45, 149, 0.17) 0%, rgba(38, 10, 40, 0.92) 100%);
  box-shadow: 0 0 14px rgba(255, 45, 149, 0.45), inset 0 0 18px rgba(255, 45, 149, 0.16);
  --mark: 255, 45, 149;
  --mark-solid: var(--accent);
}
.cell-btn.win {
  border: 2px solid var(--accent-4);
  background: linear-gradient(180deg, rgba(57, 255, 168, 0.17) 0%, rgba(8, 36, 34, 0.92) 100%);
  box-shadow: 0 0 18px rgba(57, 255, 168, 0.55), inset 0 0 18px rgba(57, 255, 168, 0.18);
  --mark: 57, 255, 168;
  --mark-solid: var(--accent-4);
}
@media (hover: hover) {
  .bingo-grid:not(.locked) .cell-btn:hover {
    border-color: var(--accent-2);
    box-shadow: 0 0 16px rgba(34, 224, 255, 0.4), inset 0 0 20px rgba(34, 224, 255, 0.14);
    transform: translateY(-2px);
  }
}
.cell-btn:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 3px; }
.bingo-grid:not(.locked) .cell-btn:active { transform: translateY(1px); }
.locked .cell-btn { cursor: default; }

.text {
  position: relative; z-index: 1;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: var(--lines);
  line-clamp: var(--lines);
  overflow: hidden;
  font-size: var(--fs);
  line-height: 1.2;
  font-weight: var(--fw);
  overflow-wrap: break-word;
  hyphens: auto;
  text-wrap: balance;
}
.marked .text, .win .text {
  color: #fff;
  text-shadow: 0 0 3px var(--on-accent), 0 0 3px var(--on-accent), 0 0 8px var(--on-accent);
}

/* Діагональна риска через клітинку */
.stroke {
  position: absolute; inset: 0; pointer-events: none;
  background:
    linear-gradient(to top right, transparent calc(50% - 7px), rgba(var(--mark), 0.16) 50%, transparent calc(50% + 7px)),
    linear-gradient(to top right, transparent calc(50% - 1.6px), rgba(var(--mark), 0.95) calc(50% - 0.8px), rgba(var(--mark), 0.95) calc(50% + 0.8px), transparent calc(50% + 1.6px));
}
.badge {
  position: absolute; z-index: 2;
  top: var(--badge-at); right: var(--badge-at);
  width: var(--badge); height: var(--badge);
  border-radius: 50%;
  background: var(--mark-solid);
  color: var(--on-accent);
  display: flex; align-items: center; justify-content: center;
  box-shadow: 0 0 8px var(--mark-solid);
}
.badge svg { width: var(--chk); height: var(--chk); }

.frame {
  pointer-events: none;
  position: absolute;
  border: 2px solid var(--accent-4);
  border-radius: 16px;
  box-shadow: 0 0 18px rgba(57, 255, 168, 0.6), inset 0 0 14px rgba(57, 255, 168, 0.3);
}
.small .frame { border-radius: 10px; }
.dot {
  pointer-events: none;
  position: absolute; z-index: 3;
  border-radius: 50%;
  background: var(--accent-4);
  box-shadow: 0 0 10px var(--accent-4), 0 0 22px rgba(57, 255, 168, 0.65);
}
</style>
