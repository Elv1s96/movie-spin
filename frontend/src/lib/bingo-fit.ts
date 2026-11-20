// Підбір шрифту для тексту в клітинці бінго — логіка fit() з макета
// (design/bingo/components/Grid.dc.html). Площа клітинки ділиться на
// приблизну площу символу, далі шрифт обмежується найдовшим словом (щоб воно
// не рвалося) і межами для малих/середніх/великих клітинок. Решту, що не
// влізла, обрізає line-clamp на `lines` рядків.

export interface CellFit {
  /** Внутрішній відступ клітинки, px. */
  pad: number
  /** Розмір шрифту, px. */
  fontSize: number
  /** Скільки рядків показати до обрізання. */
  lines: number
  /** Насиченість: короткі варіанти жирніші. */
  weight: 600 | 700
}

/** Клітинки, вужчі за це, рахуються «малими» (телефон, табличка-приклад). */
export const SMALL_CELL = 90

export function fitCellText(cell: number, text: string): CellFit {
  const small = cell < SMALL_CELL
  const pad = small ? 5 : cell < 140 ? 10 : 14
  const inner = Math.max(1, cell - pad * 2)
  const len = Math.max(text.length, 6)
  let f = Math.sqrt((inner * inner) / (0.6 * 1.2 * len)) * 0.9
  const longest = text
    .split(/\s+/)
    .reduce((m, w) => Math.max(m, w.replace(/[«»()",.!?:]/g, '').length), 1)
  f = Math.min(f, inner / (longest * 0.64))
  const maxF = small ? 11 : cell < 140 ? 17 : 22
  const minF = small ? 8 : 10
  f = Math.max(minF, Math.min(maxF, f))
  const lines = Math.max(2, Math.floor(inner / (f * 1.2)))
  return { pad, fontSize: Math.round(f * 10) / 10, lines, weight: len <= 24 ? 700 : 600 }
}
