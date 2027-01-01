import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  BadRequest, boardChanges, boardOwner, boardRow, careCounts, connecticutDay, monthOf, playFlock, readAction, readFlock,
  type BroughtHen, type Flock, type FlockAction, type FlockMoment,
} from '../shared-flock';
import { todayInConnecticut } from '../shared-membership';
import { NEEDS, needLevel } from '../shared-hen';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOON = Date.UTC(2027, 0, 10, 17); // noon in Connecticut

let ids = 0;
const at = (now: number, random = () => 0.9): FlockMoment => ({ now, day: connecticutDay(now), random, newId: () => `id-${++ids}`, owner: 'Ann B.' });
const brought = (over: Partial<BroughtHen> = {}): BroughtHen => ({
  id: 'browser-1', name: 'Dolly', breed: 'silkie', adoptedAt: NOON - 3 * DAY,
  eggs: ['cream', 'gold'], eggDays: ['2027-01-07', null], collected: 1, ...over,
});
const save = (over: Partial<BroughtHen> = {}, now = NOON) => playFlock(null, { action: 'save', hen: brought(over) }, at(now)).flock!;
const henId = (flock: Flock) => Object.keys(flock.hens)[0]!;
const play = (flock: Flock, action: FlockAction, now: number, random?: () => number) => playFlock(flock, action, at(now, random));
const tend = (flock: Flock, now: number, random?: () => number) =>
  NEEDS.reduce((f, need) => play(f, { action: 'care', hen: henId(f), need }, now, random).flock!, flock);

describe('saving a hen from a browser', () => {
  it('keeps her name, breed and eggs, and starts her a little hungry on the server\'s time', () => {
    const flock = save();
    const hen = flock.hens[henId(flock)]!;
    expect(flock).toMatchObject({ v: 1, rev: 1, brought: 2, collected: 1, lastEggDay: null, months: {} });
    expect(flock.eggs).toEqual([
      { color: 'cream', day: '2027-01-07', hen: henId(flock) }, { color: 'gold', day: null, hen: henId(flock) },
    ]);
    expect(hen).toMatchObject({ name: 'Dolly', breed: 'silkie', joinedAt: NOON, browserId: 'browser-1', bornAt: NOON - 33 * DAY });
    expect(henId(flock)).not.toBe('browser-1');
    expect(needLevel(hen, 'food', NOON)).toBeCloseTo(0.35);
  });

  it('never replaces a hen who is already there', () => {
    const flock = save();
    const again = play(flock, { action: 'save', hen: brought({ name: 'Reba' }) }, NOON + HOUR);
    expect(again).toMatchObject({ events: [], refused: null });
    expect(again.flock).toBe(flock);
  });

  it('lets her lay the day she moves in, even if she laid in the browser', () => {
    expect(tend(save({ eggDays: ['2027-01-09', '2027-01-10'] }), NOON).eggs).toHaveLength(3);
  });

  it('keeps an honest egg for every day, and drops what is not possible', () => {
    const eggs = (n: number, now: number, collected = n) => save({ eggs: Array(n).fill('cream'), eggDays: Array(n).fill(null), collected }, now);
    // Laid on the 1st, 2nd and 3rd.
    expect(eggs(3, Date.UTC(2027, 0, 3, 17)).eggs).toHaveLength(3);
    expect(eggs(1, Date.UTC(2027, 0, 1, 12)).eggs).toHaveLength(1);
    const greedy = eggs(2000, NOON, 1995);
    expect(greedy.eggs).toHaveLength(11);
    expect(greedy).toMatchObject({ brought: 11, collected: 6 });
  });

  it('cleans up anything odd instead of refusing her', () => {
    const odd = save({
      name: ' \u202eDol\u0000ly\u200b 🐔🐔🐔🐔🐔🐔🐔🐔🐔🐔 ', breed: 'constructor', adoptedAt: 9e15,
      eggs: ['purple', 'blue'], eggDays: ['2031-01-01', '2020-01-01'], collected: 99,
    });
    const hen = odd.hens[henId(odd)]!;
    expect(hen.name).toBe('Dolly 🐔🐔🐔🐔🐔🐔🐔');
    expect(hen).toMatchObject({ breed: 'rhode-island-red', bornAt: NOON - 30 * DAY });
    expect(odd.eggs.map(e => [e.color, e.day])).toEqual([['brown', null], ['blue', null]]);
    expect(odd.collected).toBe(2);
    expect(Object.values(save({ name: '\ud83d' }).hens)[0]!.name).toBe('Henrietta');
    expect(Object.values(save({ adoptedAt: 0 }).hens)[0]!.bornAt).toBe(Date.UTC(2027, 0, 1, 5) - 30 * DAY);
  });
});

describe('looking after a saved hen', () => {
  it('lays one egg a day, by Connecticut\'s day', () => {
    const first = tend(save(), NOON);
    expect(first).toMatchObject({ lastEggDay: '2027-01-10', months: { '2027-01': { eggs: 1, gold: 0 } } });
    expect(first.eggs[2]).toEqual({ color: 'cream', day: '2027-01-10', hen: henId(first) });
    expect(tend(first, NOON + 7 * HOUR).eggs).toHaveLength(3);
    const midnight = Date.UTC(2027, 0, 11, 5);
    expect(tend(first, midnight - 1).eggs).toHaveLength(3);
    expect(tend(first, midnight).eggs).toHaveLength(4);
  });

  it('refuses food and water too soon, says when, and changes nothing', () => {
    const fed = tend(save(), NOON);
    for (const [need, hours] of [['food', 6], ['water', 3]] as const) {
      const early = play(fed, { action: 'care', hen: henId(fed), need }, NOON + HOUR);
      expect(early).toEqual({ flock: fed, events: [], refused: 'too_soon', readyIn: (hours - 1) * HOUR });
      expect(early.flock).toBe(fed);
    }
  });

  it('does not lay for a hen who has not been looked after', () => {
    const flock = save();
    const petted = play(flock, { action: 'care', hen: henId(flock), need: 'love' }, NOON);
    expect(petted.events).toEqual([]);
  });

  it('saves petting about once an hour, but never misses an egg over it', () => {
    const late = Date.UTC(2027, 0, 11, 4, 50); // 11:50pm
    const fed = tend(save(), late);
    const pet = (flock: Flock, now: number) => play(flock, { action: 'care', hen: henId(flock), need: 'love' }, now);
    expect(pet(fed, late + 5 * MINUTE).flock).toBe(fed);
    expect(careCounts(fed, henId(fed), 'love', late + 5 * MINUTE)).toBe(false);
    expect(careCounts(fed, henId(fed), 'love', late + 20 * MINUTE)).toBe(true);
    expect(pet(fed, late + 20 * MINUTE).events).toEqual([{ type: 'laid', color: 'cream' }]);
  });

  it('keeps months apart, and gets both daylight saving days right', () => {
    const endOfJanuary = Date.UTC(2027, 1, 1, 4, 59);
    const before = tend(save({}, endOfJanuary), endOfJanuary);
    const after = tend(before, endOfJanuary + 2 * MINUTE);
    expect(after.months).toEqual({ '2027-01': { eggs: 1, gold: 0 }, '2027-02': { eggs: 1, gold: 0 } });
    // Clocks change on March 14 and November 7.
    expect([Date.UTC(2027, 2, 14, 4, 59), Date.UTC(2027, 2, 14, 5), Date.UTC(2027, 2, 15, 3, 59), Date.UTC(2027, 2, 15, 4)].map(connecticutDay))
      .toEqual(['2027-03-13', '2027-03-14', '2027-03-14', '2027-03-15']);
    expect([Date.UTC(2027, 10, 7, 3, 59), Date.UTC(2027, 10, 7, 4), Date.UTC(2027, 10, 8, 4, 59), Date.UTC(2027, 10, 8, 5)].map(connecticutDay))
      .toEqual(['2027-11-06', '2027-11-07', '2027-11-07', '2027-11-08']);
    for (let t = NOON; t < NOON + 400 * DAY; t += 7 * HOUR) expect(connecticutDay(t)).toBe(todayInConnecticut(new Date(t)));
  });

  it('never picks up more eggs than there are, or puts any back', () => {
    const flock = save();
    const pick = (f: Flock, collected: number) => play(f, { action: 'collect', collected }, NOON).flock!;
    expect(pick(flock, 2).collected).toBe(2);
    expect(pick(flock, 999).collected).toBe(2);
    expect(pick(flock, 0)).toBe(flock);
  });

  it('turns everything down without a hen', () => {
    for (const action of [{ action: 'care', hen: 'x', need: 'food' }, { action: 'collect', collected: 1 }, { action: 'joinBoard', showName: true }] as FlockAction[]) {
      expect(playFlock(null, action, at(NOON))).toMatchObject({ flock: null, refused: 'no_hen' });
    }
    for (const hen of ['nobody', 'constructor', '__proto__', 'toString']) {
      expect(play(save(), { action: 'care', hen, need: 'food' }, NOON).refused).toBe('no_hen');
    }
  });

  it('fills in an older flock, and keeps what it does not know', () => {
    const { board, months, ...older } = save();
    expect([board, months]).toBeTruthy();
    const read = readFlock({ ...older, coopSize: 4, hens: { h: { ...older.hens[henId(older as Flock)], hat: 'bonnet' } } })!;
    expect(read.board).toEqual({ on: false, id: null, owner: null, hidden: false, announced: false });
    const fed = play(read, { action: 'care', hen: 'h', need: 'food' }, NOON).flock!;
    expect(fed).toMatchObject({ coopSize: 4, hens: { h: { hat: 'bonnet' } } });
    expect(readFlock(undefined)).toBe(null);
  });
});

describe('the leaderboard', () => {
  const join = (flock: Flock, now = NOON) => play(flock, { action: 'joinBoard', showName: true }, now);
  const leave = (flock: Flock, now = NOON) => play(flock, { action: 'leaveBoard' }, now).flock!;

  it('shows who she belongs to, her name, breed and this month\'s eggs, and never counts the ones she brought', () => {
    const on = join(tend(save(), NOON, () => 0)).flock!;
    expect(boardRow(on, '2027-01')).toEqual({ owner: 'Ann B.', hens: [{ name: 'Dolly', breed: 'silkie' }], eggs: 1, gold: 1 });
    expect(boardRow(on, '2027-02')).toBe(null);
    expect(boardRow(join(save()).flock!, '2027-01')).toBe(null);
  });

  it('only names someone who joined since it started asking, and forgets them when they leave', () => {
    const on = join(tend(save(), NOON)).flock!;
    expect(save().board.owner).toBe(null);
    expect(leave(on).board.owner).toBe(null);
    const { owner: _, ...older } = on.board;
    const old = readFlock({ ...on, board: older })!;
    expect(boardRow(tend(old, NOON + DAY), '2027-01')).toMatchObject({ owner: null, eggs: 2 });
  });

  it('shows a first name and last initial, and never more', () => {
    const names: [string, string | null][] = [
      ['Ann Baker', 'Ann B.'], ['Ann Marie Baker', 'Ann B.'], ['  Ann   Baker ', 'Ann B.'], ['Ann\u00a0Baker', 'Ann B.'],
      ['Ann Baker Jr.', 'Ann B.'], ['Ann Baker III', 'Ann B.'], ['Ann Baker (Smith)', 'Ann B.'], ['Anne-Marie de la cruz', 'Anne-Marie C.'],
      ['Ann \u{1f414}', 'Ann'], ['\u{1f414} Ann Baker', 'Ann B.'], ['Ann', 'Ann'], ['Ann \u{20000}x', 'Ann \u{20000}.'], ['Élodie Ångström', 'Élodie Å.'],
      ['x'.repeat(99), 'x'.repeat(30)], ['李小龍', null], ['', null], ['  ', null], ['\u{1f414}', null],
    ];
    for (const [full, shown] of names) expect(boardOwner(full), full).toBe(shown);
  });

  it('lists every hen in the flock, oldest member first', () => {
    const on = join(tend(save(), NOON)).flock!;
    const hen = on.hens[henId(on)]!;
    const two = { ...on, hens: { a: { ...hen, name: 'Reba', joinedAt: NOON + DAY }, ...on.hens } };
    expect(boardRow(two, '2027-01')!.hens.map(h => h.name)).toEqual(['Dolly', 'Reba']);
  });

  it('gives her one ID however often she joins, and a new one if she left', () => {
    const on = join(tend(save(), NOON));
    expect(on.events).toEqual([{ type: 'joined', first: true }]);
    const twice = join(on.flock!);
    expect(twice).toMatchObject({ events: [] });
    expect(twice.flock).toBe(on.flock);
    const back = join(leave(on.flock!));
    expect(back.events).toEqual([{ type: 'joined', first: false }]);
    expect(back.flock!.board.id).not.toBe(on.flock!.board.id);
  });

  it('ignores a join sent before something else happened', () => {
    const flock = tend(save(), NOON);
    const asked: FlockAction = { action: 'joinBoard', showName: true, rev: flock.rev };
    const left = leave(play(flock, asked, NOON).flock!);
    const late = play(left, asked, NOON);
    expect(late.flock).toBe(left);
    expect(late.events).toEqual([]);
    expect(join(left).flock!.board.on).toBe(true); // tabs that don't send one still work
  });

  it('keeps a hidden hen hidden if she leaves and joins again', () => {
    const on = join(tend(save(), NOON)).flock!;
    const hidden = { ...on, board: { ...on.board, hidden: true } };
    expect(boardChanges(on, hidden, '2027-01')).toEqual({ remove: [{ month: '2027-01', id: on.board.id }], write: null });
    const back = join(leave(hidden)).flock!;
    expect(back.board).toMatchObject({ on: true, hidden: true });
    expect(boardChanges(hidden, back, '2027-01').write).toBe(null);
  });
});

describe('requests', () => {
  const hen = brought();
  it('reads the five it knows', () => {
    for (const ok of [{ action: 'save', hen }, { action: 'care', hen: 'x', need: 'love' }, { action: 'collect', collected: 3 }, { action: 'joinBoard', showName: true }, { action: 'leaveBoard' }]) {
      expect(readAction(ok)).toEqual(ok);
    }
  });

  it('throws out everything else', () => {
    const bad: unknown[] = [
      null, undefined, 7, 'save', [], {}, { action: 'constructor' }, { action: 'giveEggs' }, { action: ['save'] },
      { action: 'joinBoard' }, { action: 'joinBoard', showName: 'yes' }, { action: 'joinBoard', showName: true, rev: -1 }, { action: 'joinBoard', showName: true, rev: '3' }, { action: 'joinBoard', showName: true, owner: 'Zach A.' }, { action: 'care', hen: 'x', need: 'eggs' }, { action: 'care', hen: 7, need: 'food' },
      { action: 'care', hen: 'x', need: 'food', now: 0 }, { action: 'care', hen: 'x'.repeat(65), need: 'food' },
      { action: 'collect', collected: -1 }, { action: 'collect', collected: 2.5 }, { action: 'collect', collected: NaN }, { action: 'collect', collected: '3' },
      { action: 'save' }, { action: 'save', hen: [] }, { action: 'save', hen: { ...hen, caredAt: {} } }, { action: 'save', hen: { ...hen, months: {} } },
      { action: 'save', hen: { ...hen, name: 'x'.repeat(201) } }, { action: 'save', hen: { ...hen, adoptedAt: Infinity } },
      { action: 'save', hen: { ...hen, eggs: Array(2001).fill('cream') } }, { action: 'save', hen: { ...hen, eggs: [{}] } }, { action: 'save', hen: { ...hen, eggs: 'gold' } },
    ];
    for (const sent of bad) expect(() => readAction(sent), JSON.stringify(sent)).toThrow(BadRequest);
  });
});

describe('a cheater with the source code', () => {
  it('never gets a second egg in a day, or a count that does not add up', () => {
    let seed = 42;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pick = <T,>(from: T[]) => from[Math.floor(rand() * from.length)]!;
    for (let run = 0; run < 60; run++) {
      let now = NOON + rand() * 40 * DAY;
      let flock: Flock | null = null;
      const rows = new Map<string, unknown>();
      for (let step = 0; step < 100; step++) {
        now += pick([0, 1, MINUTE, HOUR, 5 * HOUR, 30 * HOUR]) * rand();
        const sent = pick<unknown>([
          { action: 'save', hen: brought({ eggs: Array(Math.floor(rand() * 60)).fill('gold'), eggDays: [], collected: Math.floor(rand() * 99) }) },
          ...NEEDS.map(need => ({ action: 'care', hen: flock ? henId(flock) : 'x', need })), { action: 'care', hen: 'nobody', need: 'food' },
          { action: 'collect', collected: Math.floor(rand() * 200) }, { action: 'joinBoard', showName: true }, { action: 'joinBoard', showName: true }, { action: 'leaveBoard' },
        ]);
        const before: Flock | null = flock;
        const month = monthOf(connecticutDay(now));
        const played = playFlock(before, readAction(sent), at(now, rand));
        if (played.refused) expect(played.flock).toBe(before);
        flock = played.flock;
        if (!flock || flock === before) continue;
        expect(flock.rev).toBe((before?.rev ?? 0) + 1);
        const { remove, write } = boardChanges(before, flock, month);
        remove.forEach(r => rows.delete(`${r.month}/${r.id}`));
        if (write) rows.set(`${write.month}/${write.id}`, write.row);

        const laid = flock.eggs.slice(flock.brought).map(e => e.day!);
        expect(new Set(laid).size).toBe(laid.length);
        expect(Object.values(flock.months).reduce((n, m) => n + m.eggs, 0)).toBe(laid.length);
        expect(flock.collected).toBeLessThanOrEqual(flock.eggs.length);
        expect(flock.collected).toBeGreaterThanOrEqual(before?.collected ?? 0);
        expect(rows.size).toBeLessThanOrEqual(flock.board.on ? Object.keys(flock.months).length : 0);
        if (boardRow(flock, month)) expect(rows.get(`${month}/${flock.board.id}`)).toEqual(boardRow(flock, month));
      }
    }
  });
});

it('asks for everything it needs instead of finding it itself', () => {
  const code = readFileSync('src/shared-flock.ts', 'utf8').replace(/\/\/.*$/gm, '');
  expect(code).not.toMatch(/Date\.now|new Date\(|Math\.random|crypto|window|document|localStorage/);
  expect(code.match(/from '([^']+)'/g)).toEqual(["from './henBreeds'", "from './shared-hen'"]);
});
