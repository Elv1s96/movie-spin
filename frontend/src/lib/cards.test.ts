import { describe, expect, it } from 'vitest'
import {
  cardStats,
  checkAnswer,
  isPlayable,
  maskParts,
  normalizeAnswer,
  exportCards,
  pickNext,
  type Card,
} from './cards'

const now = new Date('2026-12-26T12:00:00Z')
const past = '2026-12-25T12:00:00Z'
const future = '2026-12-30T12:00:00Z'

function card(id: string, word: string, over: Partial<Card> = {}): Card {
  return {
    id,
    word,
    transcription: null,
    tags: [],
    box: 0,
    dueAt: past,
    correct: 0,
    wrong: 0,
    lastReviewedAt: null,
    createdAt: past,
    meanings: [
      { id: `${id}m`, definition: `def of ${id}`, translation: `пер ${id}`, definitionTranslation: null },
    ],
    ...over,
  }
}

describe('normalizeAnswer', () => {
  it('ігнорує регістр, пробіли, апострофи та «to»/артиклі', () => {
    expect(normalizeAnswer('  Give   UP ')).toBe('give up')
    expect(normalizeAnswer('to run')).toBe('run')
    expect(normalizeAnswer('The Cat')).toBe('cat')
    expect(normalizeAnswer('don’t')).toBe("don't")
    expect(normalizeAnswer('to')).toBe('to')
  })
})

describe('isPlayable', () => {
  it('режими з вводом потребують відповідного поля', () => {
    const onlyTranslation = card('a', 'cat', {
      meanings: [{ id: 'm', definition: null, translation: 'кіт', definitionTranslation: null }],
    })
    expect(isPlayable(onlyTranslation, 'translation')).toBe(true)
    expect(isPlayable(onlyTranslation, 'definition')).toBe(false)
    expect(isPlayable(card('b', 'dog', { meanings: [] }), 'word')).toBe(true)
  })
})

describe('pickNext', () => {
  it('у режимі з вводом бере спершу слова, яким настав строк', () => {
    const cards = [card('a', 'cat', { dueAt: future }), card('b', 'dog')]
    for (let i = 0; i < 20; i++) {
      const p = pickNext(cards, 'definition', now)
      expect(p?.card.id).toBe('b')
      expect(p?.due).toBe(true)
    }
  })

  it('коли строк нікому не настав — практика поза розкладом', () => {
    const p = pickNext([card('a', 'cat', { dueAt: future })], 'definition', now)
    expect(p?.card.id).toBe('a')
    expect(p?.due).toBe(false)
  })

  it('не повторює те саме слово двічі поспіль', () => {
    const cards = [card('a', 'cat'), card('b', 'dog')]
    for (let i = 0; i < 20; i++) expect(pickNext(cards, 'word', now, 'a')?.card.id).toBe('b')
    expect(pickNext([cards[0]], 'word', now, 'a')?.card.id).toBe('a')
  })

  it('слова з нижчих коробок випадають частіше', () => {
    const cards = [card('a', 'cat', { box: 0 }), card('b', 'dog', { box: 4 })]
    let low = 0
    for (let i = 0; i < 100; i++) {
      if (pickNext(cards, 'word', now, null, () => i / 100)?.card.id === 'a') low++
    }
    // Ваги 1 і 1/5 → перше слово має випасти приблизно у 83% випадків.
    expect(low).toBeGreaterThan(75)
    expect(low).toBeLessThan(92)
  })

  it('порожній пул і пул без потрібних полів дають null', () => {
    expect(pickNext([], 'word', now)).toBeNull()
    expect(pickNext([card('a', 'cat', { meanings: [] })], 'definition', now)).toBeNull()
  })

  it('показує лише значення з потрібним полем', () => {
    const c = card('a', 'run', {
      meanings: [
        { id: '1', definition: null, translation: 'бігти', definitionTranslation: null },
        { id: '2', definition: 'to move fast', translation: null, definitionTranslation: null },
      ],
    })
    for (let i = 0; i < 10; i++) expect(pickNext([c], 'definition', now)?.meaningIndex).toBe(1)
  })
})

describe('checkAnswer', () => {
  const cat = card('a', 'cat')
  const pick = { card: cat, meaningIndex: 0, ask: 'definition' as const, due: true }

  it('приймає слово без огляду на регістр і відкидає інше', () => {
    expect(checkAnswer(' Cat ', pick, 'definition', [cat])).toBe(true)
    expect(checkAnswer('dog', pick, 'definition', [cat])).toBe(false)
    expect(checkAnswer('', pick, 'definition', [cat])).toBe(false)
  })

  it('приймає синонім з тим самим перекладом', () => {
    const big = card('a', 'big', {
      meanings: [{ id: '1', definition: null, translation: 'великий', definitionTranslation: null }],
    })
    const large = card('b', 'large', {
      meanings: [{ id: '2', definition: null, translation: 'Великий', definitionTranslation: null }],
    })
    const p = { card: big, meaningIndex: 0, ask: 'translation' as const, due: true }
    expect(checkAnswer('large', p, 'translation', [big, large])).toBe(true)
    expect(checkAnswer('huge', p, 'translation', [big, large])).toBe(false)
  })
})

describe('maskParts', () => {
  const show = (text: string, word: string) =>
    maskParts(text, word)
      .map((p) => (p.masked ? '___' : p.text))
      .join('')

  it('ховає слово та його форми', () => {
    expect(show('He tried; she tries to try.', 'try')).toBe('He ___; she ___ to ___.')
    expect(show('a reluctant person hesitates', 'reluctant')).toBe('a ___ person hesitates')
    expect(show('to stop trying', 'give up')).toBe('to stop trying')
  })

  it('повертає частини «текст / пропуск» і пам’ятає, що сховано', () => {
    expect(maskParts('Making a cake.', 'make')).toEqual([
      { text: 'Making', masked: true },
      { text: ' a cake.', masked: false },
    ])
    expect(maskParts('no hint here', 'cat')).toEqual([{ text: 'no hint here', masked: false }])
    expect(maskParts('', 'cat')).toEqual([])
  })

  it('зливає сусідні пропуски в один', () => {
    expect(show('A runner runs when running.', 'run')).toBe('A ___ when ___.')
    expect(maskParts('to give away freely', 'give away')).toEqual([
      { text: 'to ', masked: false },
      { text: 'give away', masked: true },
      { text: ' freely', masked: false },
    ])
  })
})

describe('cardStats', () => {
  it('рахує всього, вивчені й ті, що на сьогодні', () => {
    const cards = [card('a', 'cat', { box: 4, dueAt: future }), card('b', 'dog'), card('c', 'fox', { box: 5 })]
    expect(cardStats(cards, now)).toEqual({ total: 3, learned: 2, due: 2 })
  })
})

describe('змішаний режим', () => {
  const m = (definition: string | null, translation: string | null) => ({ id: 'm', definition, translation, definitionTranslation: null })

  it('бере слова, де є визначення або переклад', () => {
    expect(isPlayable(card('a', 'cat', { meanings: [m(null, 'кіт')] }), 'mixed')).toBe(true)
    expect(isPlayable(card('b', 'dog', { meanings: [m('an animal', null)] }), 'mixed')).toBe(true)
    expect(isPlayable(card('c', 'fox', { meanings: [] }), 'mixed')).toBe(false)
  })

  it('питає те, що у слова є, а коли є обидва — то одне, то інше', () => {
    const onlyTr = card('a', 'cat', { meanings: [m(null, 'кіт')] })
    for (let i = 0; i < 10; i++) expect(pickNext([onlyTr], 'mixed', now)?.ask).toBe('translation')
    const both = card('b', 'dog', { meanings: [m('an animal', 'пес')] })
    const asked = new Set<string>()
    for (let i = 0; i < 100; i++) asked.add(pickNext([both], 'mixed', now, null, () => i / 100)!.ask)
    expect([...asked].sort()).toEqual(['definition', 'translation'])
  })

  it('в інших режимах ask дорівнює режиму', () => {
    expect(pickNext([card('a', 'cat')], 'definition', now)?.ask).toBe('definition')
    expect(pickNext([card('a', 'cat')], 'word', now)?.ask).toBe('word')
  })
})

describe('exportCards', () => {
  it('віддає вміст і прогрес без внутрішніх id', () => {
    const out = exportCards([card('a', 'cat', { tags: ['animals'], box: 2 })], now)
    expect(out.cards).toHaveLength(1)
    expect(out.cards[0]).toMatchObject({ word: 'cat', tags: ['animals'], box: 2 })
    expect(JSON.stringify(out)).not.toContain('"id"')
  })
})
