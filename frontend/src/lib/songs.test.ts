import { describe, expect, it } from 'vitest'
import { countFileLines, findSuggestions, linePieces, pickWord, readLyricsFile, type SongMark } from './songs'

const mark = (start: number, end: number, line = 0): SongMark => ({ id: `m${start}`, line, start, end, cardId: 'c1' })

describe('linePieces', () => {
  it('розбиває рядок на слова й розділові знаки', () => {
    const pieces = linePieces("Evil, am I evil? Don't", [])
    expect(pieces.filter((p) => p.kind === 'word').map((p) => p.text)).toEqual(['Evil', 'am', 'I', 'evil', "Don't"])
    expect(pieces.map((p) => p.text).join('')).toBe("Evil, am I evil? Don't")
  })

  it('підсвічення йде одним шматком, навіть якщо це фраза', () => {
    const pieces = linePieces('Through the empty eyes of you', [mark(12, 22)])
    const m = pieces.find((p) => p.kind === 'mark')!
    expect(m.text).toBe('empty eyes')
    expect(pieces.map((p) => p.text).join('')).toBe('Through the empty eyes of you')
    expect(pieces.every((p) => p.text === 'Through the empty eyes of you'.slice(p.start, p.end))).toBe(true)
  })
})

describe('pickWord', () => {
  const w = (start: number, end: number, line = 0) => ({ line, start, end })

  it('перше слово вибирає, друге розтягує до фрази', () => {
    const first = pickWord(null, w(12, 17), [])
    expect(first).toEqual(w(12, 17))
    expect(pickWord(first, w(18, 22), [])).toEqual(w(12, 22))
    expect(pickWord(first, w(0, 7), [])).toEqual(w(0, 17))
  })

  it('повторний клік знімає вибір, інший рядок починає заново', () => {
    expect(pickWord(w(12, 17), w(12, 17), [])).toBeNull()
    expect(pickWord(w(12, 17), w(0, 4, 1), [])).toEqual(w(0, 4, 1))
  })

  it('клік усередині фрази лишає одне слово', () => {
    expect(pickWord(w(0, 22), w(12, 17), [])).toEqual(w(12, 17))
  })

  it('фраза не перестрибує через підсвічення', () => {
    expect(pickWord(w(0, 7), w(18, 22), [mark(12, 17)])).toEqual(w(18, 22))
  })
})

describe('findSuggestions', () => {
  const lines = [
    { original: 'Evil, am I evil?', translation: '' },
    { original: 'Through the empty eyes, devilish', translation: '' },
  ]

  it('знаходить слова з карток по межах слів, без регістру', () => {
    const found = findSuggestions(lines, [], [{ id: 'c1', word: 'evil' }])
    expect(found).toEqual([
      { line: 0, start: 0, end: 4, cardId: 'c1' },
      { line: 0, start: 11, end: 15, cardId: 'c1' },
    ])
  })

  it('фраза має перевагу над словом, підсвічене пропускає', () => {
    const cards = [{ id: 'c1', word: 'eyes' }, { id: 'c2', word: 'empty eyes' }]
    expect(findSuggestions(lines, [], cards)).toEqual([{ line: 1, start: 12, end: 22, cardId: 'c2' }])
    expect(findSuggestions(lines, [mark(12, 22, 1)], cards)).toEqual([])
  })
})

describe('readLyricsFile', () => {
  it('читає список і пробачає кому в кінці', () => {
    expect(readLyricsFile('[{"original":"a"}]')).toEqual([{ original: 'a' }])
    expect(readLyricsFile('[{"original":"a"},\n]')).toEqual([{ original: 'a' }])
    expect(readLyricsFile('{"lines":[{"original":"a"}]}')).toEqual([{ original: 'a' }])
  })

  it('рахує рядки і в куплетах, і в суцільному списку', () => {
    expect(countFileLines([{ section: 'A', lines: [{ original: 'a' }, { original: '' }] }, { section: 'B', lines: [{ original: 'b' }] }])).toBe(2)
    expect(countFileLines([{ original: 'a' }, { original: '' }])).toBe(1)
  })

  it('не JSON і не список — null', () => {
    expect(readLyricsFile('привіт')).toBeNull()
    expect(readLyricsFile('{"a":1}')).toBeNull()
  })
})
