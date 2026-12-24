import { describe, expect, it } from 'vitest'
import {
  buildSubtitles,
  decodeBytes,
  detectEncoding,
  parseSubtitles,
  translatedFileName,
} from './subtitles'

const SRT = [
  '1',
  '00:00:01,000 --> 00:00:03,500',
  'Kurwa, znowu pada.',
  '',
  '2',
  '00:00:04,000 --> 00:00:06,000',
  '<i>Hal, gdzie',
  'jesteś?</i>',
  '',
  '3',
  '00:00:07,000 --> 00:00:08,000',
  '2814',
  '',
].join('\r\n')

describe('parseSubtitles', () => {
  it('розбирає SRT на репліки, не чіпаючи номери й таймкоди', () => {
    const p = parseSubtitles(SRT)
    expect(p.kind).toBe('srt')
    expect(p.cues).toHaveLength(3)
    expect(p.cues[0].head).toEqual(['1', '00:00:01,000 --> 00:00:03,500'])
    expect(p.cues[1].text).toBe('<i>Hal, gdzie\njesteś?</i>')
    // Репліка з самого числа не плутається з номером наступної.
    expect(p.cues[2].text).toBe('2814')
  })

  it('не плутає число в тексті з номером наступної репліки', () => {
    const p = parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\n42\n\n2\n00:00:03,000 --> 00:00:04,000\nTak.\n')
    expect(p.cues.map((c) => c.text)).toEqual(['42', 'Tak.'])
    expect(p.cues[1].head[0]).toBe('2')
  })

  it('лишає репліку без тексту, але не рахує її до перекладу', () => {
    const p = parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\n\n2\n00:00:03,000 --> 00:00:04,000\nTak.\n')
    expect(p.cues).toHaveLength(2)
    expect(p.translatable).toBe(1)
  })

  it('терпить SRT без номерів реплік і без порожніх рядків між ними', () => {
    const p = parseSubtitles('00:00:01,000 --> 00:00:02,000\nA\n00:00:03,000 --> 00:00:04,000\nB')
    expect(p.cues.map((c) => c.text)).toEqual(['A', 'B'])
    expect(p.cues[0].head).toEqual(['00:00:01,000 --> 00:00:02,000'])
  })

  it('текст без таймкодів перекладає порядково', () => {
    const p = parseSubtitles('Перший\n\nДругий\n')
    expect(p.kind).toBe('plain')
    expect(p.cues.map((c) => c.text)).toEqual(['Перший', 'Другий'])
  })
})

describe('buildSubtitles', () => {
  it('підставляє переклад і зберігає таймкоди байт-у-байт', () => {
    const p = parseSubtitles(SRT)
    const out = buildSubtitles(
      p,
      new Map([
        [0, 'Курва, знову дощ.'],
        [1, '<i>Геле, де\n\nти?</i>'],
      ]),
    )
    expect(out).toBe(
      [
        '1',
        '00:00:01,000 --> 00:00:03,500',
        'Курва, знову дощ.',
        '',
        '2',
        '00:00:04,000 --> 00:00:06,000',
        '<i>Геле, де',
        'ти?</i>',
        '',
        '3',
        '00:00:07,000 --> 00:00:08,000',
        '2814',
        '',
      ].join('\n'),
    )
  })

  it('після перекладу файл розбирається в ту саму кількість реплік', () => {
    const p = parseSubtitles(SRT)
    const out = buildSubtitles(p, new Map(p.cues.map((c) => [c.id, `переклад ${c.id}`])))
    const again = parseSubtitles(out)
    expect(again.cues.map((c) => c.head)).toEqual(p.cues.map((c) => c.head))
  })

  it('простий текст зберігає порожні рядки', () => {
    const p = parseSubtitles('One\n\nTwo')
    expect(buildSubtitles(p, new Map([[0, 'Один'], [1, 'Два']]))).toBe('Один\n\nДва')
  })
})

describe('кодування', () => {
  it('упізнає UTF-8', () => {
    const bytes = new TextEncoder().encode('Zażółć gęślą jaźń')
    expect(detectEncoding(bytes)).toBe('utf-8')
  })

  it('польський файл у Windows-1250', () => {
    // «Gdzie jesteś? Żółć.» у cp1250
    const bytes = new Uint8Array([
      0x47, 0x64, 0x7a, 0x69, 0x65, 0x20, 0x6a, 0x65, 0x73, 0x74, 0x65, 0x9c, 0x3f, 0x20, 0xaf,
      0xf3, 0xb3, 0xe6, 0x2e,
    ])
    expect(detectEncoding(bytes)).toBe('windows-1250')
    expect(decodeBytes(bytes, 'windows-1250')).toBe('Gdzie jesteś? Żółć.')
  })

  it('кириличний файл у Windows-1251', () => {
    // «Привет» у cp1251
    const bytes = new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2])
    expect(detectEncoding(bytes)).toBe('windows-1251')
    expect(decodeBytes(bytes, 'windows-1251')).toBe('Привет')
  })
})

describe('translatedFileName', () => {
  it('додає .uk перед розширенням', () => {
    expect(translatedFileName('Lanterns.S01E01.pl.srt')).toBe('Lanterns.S01E01.pl.uk.srt')
    expect(translatedFileName('napisy.txt')).toBe('napisy.uk.txt')
  })
})
