/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument */
import { SongsService } from './songs.service';
import { overlaps, parseLyrics, songTag, validRange } from './songs-lyrics';

describe('parseLyrics', () => {
  it('суцільний список: бере оригінал і переклад, чистить пробіли', () => {
    expect(
      parseLyrics([
        { original: '  Evil,  am I evil? ', translation: 'Зло?' },
        { original: 'Evil, I am evil' },
      ]),
    ).toEqual({
      lines: [
        { original: 'Evil, am I evil?', translation: 'Зло?' },
        { original: 'Evil, I am evil', translation: '' },
      ],
      sections: null,
    });
  });

  it('порожній рядок лишає проміжком між куплетами, зайві прибирає', () => {
    const { lines } = parseLyrics([
      { original: '' },
      { original: 'a' },
      { original: '' },
      { original: '' },
      { original: 'b' },
      { original: '' },
    ])!;
    expect(lines.map((l) => l.original)).toEqual(['a', '', 'b']);
  });

  it("куплети: назва обов'язкова, виконавці — ні", () => {
    const r = parseLyrics([
      {
        section: ' Chorus ',
        performers: ['Danny', ' Charlie Scene '],
        lines: [{ original: 'a', translation: 'а' }, { original: '' }],
      },
      { section: 'Verse 1', lines: [{ original: 'b' }, { original: 'c' }] },
      { section: 'Empty', lines: [] },
    ])!;
    expect(r.lines.map((l) => l.original)).toEqual(['a', 'b', 'c']);
    expect(r.sections).toEqual([
      {
        title: 'Chorus',
        performers: ['Danny', 'Charlie Scene'],
        start: 0,
        count: 1,
      },
      { title: 'Verse 1', performers: [], start: 1, count: 2 },
    ]);
  });

  it('куплет без назви чи з кривими виконавцями — відмова', () => {
    expect(parseLyrics([{ lines: [{ original: 'a' }] }])).toBeNull();
    expect(
      parseLyrics([{ section: '', lines: [{ original: 'a' }] }]),
    ).toBeNull();
    expect(
      parseLyrics([
        { section: 'A', performers: 'Danny', lines: [{ original: 'a' }] },
      ]),
    ).toBeNull();
    expect(
      parseLyrics([
        { section: 'A', lines: [{ original: 'a' }] },
        { original: 'b' },
      ]),
    ).toBeNull();
  });

  it('відхиляє не список, не рядки й порожній текст', () => {
    expect(parseLyrics({ lines: [] })).toBeNull();
    expect(parseLyrics(['a'])).toBeNull();
    expect(parseLyrics([{ original: 5 }])).toBeNull();
    expect(parseLyrics([{ original: '' }])).toBeNull();
    expect(parseLyrics([{ original: 'x'.repeat(501) }])).toBeNull();
  });
});

describe('межі підсвічення', () => {
  const lines = [{ original: 'empty eyes of you', translation: '' }];

  it('validRange приймає слово чи фразу в межах рядка', () => {
    expect(validRange(lines, { line: 0, start: 0, end: 10 })).toBe(true);
    expect(validRange(lines, { line: 0, start: 6, end: 10 })).toBe(true);
    expect(validRange(lines, { line: 0, start: 5, end: 10 })).toBe(false);
    expect(validRange(lines, { line: 0, start: 6, end: 40 })).toBe(false);
    expect(validRange(lines, { line: 1, start: 0, end: 2 })).toBe(false);
    expect(validRange(lines, { line: 0, start: 4, end: 4 })).toBe(false);
  });

  it('overlaps бачить перетин лише в одному рядку', () => {
    const a = { line: 0, start: 0, end: 5 };
    expect(overlaps(a, { line: 0, start: 4, end: 8 })).toBe(true);
    expect(overlaps(a, { line: 0, start: 5, end: 8 })).toBe(false);
    expect(overlaps(a, { line: 1, start: 0, end: 5 })).toBe(false);
  });

  it('songTag — назва в нижньому регістрі, не довша за тег картки', () => {
    expect(songTag('  Am I  Evil? ')).toBe('am i evil?');
    expect(songTag('x'.repeat(40))).toHaveLength(30);
  });
});

describe('SongsService.addMarks', () => {
  const make = (marks: any[] = [], cards: any[] = []) => {
    const song = {
      id: 's1',
      userId: 'u1',
      title: 'Am I Evil?',
      lines: [{ original: 'empty eyes of you', translation: '' }],
    };
    const prisma: any = {
      song: {
        findUnique: jest.fn().mockResolvedValue(song),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ ...song, marks: [] }),
      },
      songMark: {
        findMany: jest.fn().mockResolvedValue(marks),
        createMany: jest.fn((a): unknown => a),
      },
      card: {
        findMany: jest.fn().mockResolvedValue(cards),
        update: jest.fn((a): unknown => a),
      },
      $transaction: jest.fn().mockResolvedValue([]),
    };
    return { service: new SongsService(prisma), prisma };
  };
  const mark = { line: 0, start: 6, end: 10, cardId: 'c1' };

  it('створює підсвічення й ставить картці тег пісні', async () => {
    const { service, prisma } = make([], [{ id: 'c1', tags: ['noun'] }]);
    await service.addMarks('s1', 'u1', { marks: [mark] });
    expect(prisma.songMark.createMany).toHaveBeenCalledWith({
      data: [{ songId: 's1', ...mark }],
    });
    expect(prisma.card.update).toHaveBeenCalledWith({
      where: { id: 'c1' },
      data: { tags: ['noun', 'am i evil?'] },
    });
  });

  it('не дублює тег, якщо він уже є', async () => {
    const { service, prisma } = make([], [{ id: 'c1', tags: ['am i evil?'] }]);
    await service.addMarks('s1', 'u1', { marks: [mark] });
    expect(prisma.card.update).not.toHaveBeenCalled();
  });

  it('відхиляє перетин із наявним підсвіченням і чужу картку', async () => {
    const busy = make(
      [{ line: 0, start: 0, end: 10 }],
      [{ id: 'c1', tags: [] }],
    );
    await expect(
      busy.service.addMarks('s1', 'u1', { marks: [mark] }),
    ).rejects.toThrow('вже підсвічене');
    const alien = make([], []);
    await expect(
      alien.service.addMarks('s1', 'u1', { marks: [mark] }),
    ).rejects.toThrow('Картку не знайдено');
    expect(alien.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('чужу пісню не чіпає', async () => {
    const { service } = make();
    await expect(
      service.addMarks('s1', 'u2', { marks: [mark] }),
    ).rejects.toThrow();
  });
});
