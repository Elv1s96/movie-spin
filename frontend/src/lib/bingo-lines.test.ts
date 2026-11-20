import { describe, expect, it } from 'vitest'
import { allLines, findCompletedLines, lineKey, lineLabel } from './bingo-lines'
import { formCard, freeIndex } from './bingo-card'

const SIZES = [3, 4, 5] as const

/** Індекси рядка r / стовпця c / діагоналей для size. */
const row = (size: number, r: number) => Array.from({ length: size }, (_, c) => r * size + c)
const col = (size: number, c: number) => Array.from({ length: size }, (_, r) => r * size + c)
const diag = (size: number) => Array.from({ length: size }, (_, k) => k * size + k)
const anti = (size: number) => Array.from({ length: size }, (_, k) => k * size + (size - 1 - k))
const keys = (size: number, marked: Iterable<number>, free: number | null = null) =>
  findCompletedLines(size, marked, free).map(lineKey)

describe('allLines', () => {
  it.each(SIZES)('%i×%i: size рядків, size стовпців і дві діагоналі', (size) => {
    const lines = allLines(size)
    expect(lines).toHaveLength(2 * size + 2)
    for (const l of lines) {
      expect(l.cells).toHaveLength(size)
      for (const i of l.cells) expect(i >= 0 && i < size * size).toBe(true)
    }
  })
})

describe('findCompletedLines без вільного центру', () => {
  it.each(SIZES)('%i×%i: порожня табличка — жодної лінії', (size) => {
    expect(findCompletedLines(size, [])).toEqual([])
  })

  it.each(SIZES)('%i×%i: кожен рядок, стовпець і обидві діагоналі', (size) => {
    for (let k = 0; k < size; k++) {
      expect(keys(size, row(size, k))).toEqual([`row:${k}`])
      expect(keys(size, col(size, k))).toEqual([`col:${k}`])
    }
    expect(keys(size, diag(size))).toEqual(['diag:0'])
    expect(keys(size, anti(size))).toEqual(['anti:0'])
  })

  it.each(SIZES)('%i×%i: рядок без однієї клітинки — не лінія', (size) => {
    for (let k = 0; k < size; k++) {
      expect(findCompletedLines(size, row(size, 0).filter((_, j) => j !== k))).toEqual([])
    }
  })

  it.each(SIZES)('%i×%i: уся табличка — усі лінії', (size) => {
    const everything = Array.from({ length: size * size }, (_, i) => i)
    expect(findCompletedLines(size, everything)).toHaveLength(2 * size + 2)
  })

  it('кілька ліній одночасно, у сталому порядку', () => {
    // 5×5: рядок 2 + стовпець 0 + головна діагональ
    const marked = [...row(5, 2), ...col(5, 0), ...diag(5)]
    expect(keys(5, marked)).toEqual(['row:2', 'col:0', 'diag:0'])
  })

  it('дублікати й порядок у marked не впливають', () => {
    expect(keys(3, [2, 1, 0, 1, 0])).toEqual(['row:0'])
  })

  it('приймає будь-який Iterable (Set)', () => {
    expect(keys(4, new Set(col(4, 3)))).toEqual(['col:3'])
  })
})

describe('findCompletedLines з вільним центром', () => {
  it.each([3, 5])('%i×%i: центр зараховується сам — вистачає size−1 клітинок через центр', (size) => {
    const free = freeIndex(size, true)!
    expect(free).toBe(Math.floor((size * size) / 2))
    const mid = (size - 1) / 2
    const without = (cells: number[]) => cells.filter((i) => i !== free)
    expect(keys(size, without(row(size, mid)), free)).toEqual([`row:${mid}`])
    expect(keys(size, without(col(size, mid)), free)).toEqual([`col:${mid}`])
    expect(keys(size, without(diag(size)), free)).toEqual(['diag:0'])
    expect(keys(size, without(anti(size)), free)).toEqual(['anti:0'])
  })

  it.each([3, 5])('%i×%i: без передачі free та сама розмітка лінії не дає', (size) => {
    const free = freeIndex(size, true)!
    expect(findCompletedLines(size, diag(size).filter((i) => i !== free))).toEqual([])
  })

  it('сам лише вільний центр — не лінія', () => {
    expect(findCompletedLines(5, [], freeIndex(5, true))).toEqual([])
    expect(findCompletedLines(3, [], freeIndex(3, true))).toEqual([])
  })

  it('центр не допомагає лініям, що через нього не проходять', () => {
    expect(findCompletedLines(5, row(5, 0).slice(1), freeIndex(5, true))).toEqual([])
  })

  it('4×4: вільного центру немає', () => {
    expect(freeIndex(4, true)).toBeNull()
    expect(freeIndex(4, false)).toBeNull()
    expect(freeIndex(5, false)).toBeNull()
  })

  it('чиста функція: не змінює вхідний масив', () => {
    const marked = [0, 1]
    findCompletedLines(3, marked, 4)
    expect(marked).toEqual([0, 1])
  })
})

describe('lineLabel', () => {
  it('людські підписи з нумерацією з 1', () => {
    const [r0, , , c0] = allLines(3)
    expect(lineLabel(r0)).toBe('Рядок 1')
    expect(lineLabel(c0)).toBe('Стовпець 1')
    expect(lineLabel({ kind: 'diag', index: 0, cells: [] })).toBe('Діагональ')
    expect(lineLabel({ kind: 'anti', index: 0, cells: [] })).toBe('Діагональ')
  })
})

describe('formCard: кількість варіантів = size² мінус вільний центр', () => {
  const texts = Array.from({ length: 40 }, (_, i) => `v${i}`)
  it.each([
    [3, true, 8],
    [3, false, 9],
    [4, true, 16],
    [4, false, 16],
    [5, true, 24],
    [5, false, 25],
  ] as const)('%i×%i, центр=%s → %i варіантів', (size, free, need) => {
    const card = formCard(texts.slice(0, need), size, free)
    expect(card.cells).toHaveLength(size * size)
    const filled = card.cells.filter((c) => c !== null)
    expect(filled).toHaveLength(need)
    expect(new Set(filled).size).toBe(need)
    expect(filled.every((t) => t !== '')).toBe(true)
    const fi = freeIndex(size, free)
    if (fi !== null) expect(card.cells[fi]).toBeNull()
    expect(card.freeCenter).toBe(fi !== null)
  })
})
