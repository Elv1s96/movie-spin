// Пошук заповнених ліній на табличці бінго. Чиста функція без Vue, щоб її
// легко було перевірити окремо: на вході розмір і закреслені клітинки, на
// виході — усі повністю закреслені рядки, стовпці й діагоналі.

export type BingoLineKind = 'row' | 'col' | 'diag' | 'anti'

export interface BingoLine {
  kind: BingoLineKind
  /** Номер рядка чи стовпця з нуля; для діагоналей — 0. */
  index: number
  /** Індекси клітинок лінії (row * size + col). */
  cells: number[]
}

/** Усі можливі лінії таблички size×size у сталому порядку. */
export function allLines(size: number): BingoLine[] {
  const lines: BingoLine[] = []
  for (let r = 0; r < size; r++) {
    lines.push({ kind: 'row', index: r, cells: Array.from({ length: size }, (_, c) => r * size + c) })
  }
  for (let c = 0; c < size; c++) {
    lines.push({ kind: 'col', index: c, cells: Array.from({ length: size }, (_, r) => r * size + c) })
  }
  lines.push({ kind: 'diag', index: 0, cells: Array.from({ length: size }, (_, k) => k * size + k) })
  lines.push({ kind: 'anti', index: 0, cells: Array.from({ length: size }, (_, k) => k * size + (size - 1 - k)) })
  return lines
}

/**
 * Повністю закреслені лінії. `marked` — закреслені клітинки; вільну клітинку
 * (якщо є) передавай у `free`, вона зараховується автоматично.
 */
export function findCompletedLines(
  size: number,
  marked: Iterable<number>,
  free: number | null = null,
): BingoLine[] {
  const on = new Set(marked)
  if (free !== null) on.add(free)
  return allLines(size).filter((line) => line.cells.every((i) => on.has(i)))
}

/** Стабільний ключ лінії — щоб пам'ятати, які банери вже бачили. */
export function lineKey(line: BingoLine): string {
  return `${line.kind}:${line.index}`
}

/** Підпис для банера: «Рядок 3», «Стовпець 1», «Діагональ». */
export function lineLabel(line: BingoLine): string {
  switch (line.kind) {
    case 'row':
      return `Рядок ${line.index + 1}`
    case 'col':
      return `Стовпець ${line.index + 1}`
    default:
      return 'Діагональ'
  }
}
