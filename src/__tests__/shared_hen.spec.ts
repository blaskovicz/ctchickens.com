import { readFileSync } from 'node:fs';
import { HEN_NAMES, randomHenName } from '../henNames';
import { describe, it, expect } from 'vitest';
import {
  ageOf, alignDays, arrivingHungry, bornAt, canLay, careFor, isContent, NEEDS, needLevel, readyIn, type Hen,
} from '../shared-hen';
import { cleanName } from '../shared-hen';
import { BREED_IDS, breedOf } from '../henBreeds';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOON = Date.UTC(2027, 0, 4, 17);
const TODAY = '2027-01-04';
const TOMORROW = '2027-01-05';

const hen = (over: Partial<Hen> = {}): Hen => ({
  id: 'dolly', adoptedAt: NOON, name: 'Dolly', breed: 'silkie', caredAt: arrivingHungry(NOON),
  eggs: [], eggDays: [], collected: 0, lastEggDay: null, ...over,
});
// Looks after everything at once, and says what came of each.
const cared = (start: Hen, now: number, day: string, roll = 0.9) => {
  const eggs: (string | null)[] = [];
  const after = NEEDS.reduce((h, need) => {
    const result = careFor(h, need, { now, day, random: () => roll });
    eggs.push(result.egg);
    return result.hen;
  }, start);
  return { hen: after, eggs };
};

describe('shared hen rules', () => {
  it('lays on the first visit, once all three needs are met', () => {
    expect(cared(hen(), NOON, TODAY).eggs).toEqual([null, null, 'cream']);
  });

  it('lays at most one egg a day', () => {
    const first = cared(hen(), NOON, TODAY).hen;
    expect(cared(first, NOON + 8 * HOUR, TODAY).eggs).toEqual([null, null, null]);
    expect(cared(first, NOON + 24 * HOUR, TOMORROW).eggs).toEqual([null, null, 'cream']);
  });

  it('goes by the day it is given, not by the clock', () => {
    const first = cared(hen(), NOON, TODAY).hen;
    expect(canLay(first, { now: NOON + HOUR, day: TODAY })).toBe(false);
    expect(canLay(first, { now: NOON + HOUR, day: TOMORROW })).toBe(true);
  });

  it('turns down food and water too soon, without changing anything', () => {
    const fed = cared(hen(), NOON, TODAY).hen;
    const moment = (at: number) => ({ now: at, day: TODAY, random: () => 0.9 });
    for (const [need, hours] of [['food', 6], ['water', 3]] as const) {
      const early = careFor(fed, need, moment(NOON + hours * HOUR - 1));
      expect(early).toEqual({ hen: fed, egg: null, refused: 'too_soon' });
      expect(early.hen).toBe(fed);
      expect(readyIn(fed, need, NOON + hours * HOUR - 1)).toBe(1);
      expect(careFor(fed, need, moment(NOON + hours * HOUR)).refused).toBe(null);
    }
    expect(careFor(fed, 'love', moment(NOON + 1)).refused).toBe(null);
  });

  it('does not make anyone wait because the clock was set back', () => {
    expect(readyIn(cared(hen(), NOON, TODAY).hen, 'food', NOON - HOUR)).toBe(0);
  });

  it('never loses an egg to a wait', () => {
    // Whenever food or water is refused, she's still content with it.
    const fed = cared(hen(), NOON, TODAY).hen;
    for (let at = NOON; at < NOON + 48 * HOUR; at += HOUR / 4) {
      for (const need of NEEDS) if (readyIn(fed, need, at) > 0) expect(needLevel(fed, need, at)).toBeGreaterThanOrEqual(0.6);
    }
  });

  it('is content for most of a day, and runs out after a day and a half', () => {
    const fed = cared(hen(), NOON, TODAY).hen;
    expect([isContent(fed, NOON + 14 * HOUR), isContent(fed, NOON + 15 * HOUR)]).toEqual([true, false]);
    expect([needLevel(fed, 'food', NOON + 36 * HOUR), needLevel(fed, 'food', NOON + 365 * DAY)]).toEqual([0, 0]);
  });

  it('lays the egg her breed lays, and rarely a gold one', () => {
    const egg = (breed: string, roll: number) => cared(hen({ breed }), NOON, TODAY, roll).eggs[2];
    expect(BREED_IDS.map(id => egg(id, 0.5))).toEqual(BREED_IDS.map(id => breedOf(id).egg));
    expect([egg('ameraucana', 0.5), egg('ameraucana', 0), egg('ameraucana', 0.04)]).toEqual(['blue', 'gold', 'blue']);
  });

  it('saves the day of each egg, lined up even after eggs without one', () => {
    const old = hen({ eggs: ['cream', 'gold', 'cream'], eggDays: ['2027-01-01'] });
    expect(cared(old, NOON, TODAY).hen).toMatchObject({
      eggs: ['cream', 'gold', 'cream', 'cream'], eggDays: ['2027-01-01', null, null, TODAY], lastEggDay: TODAY,
    });
    expect(alignDays(['a', 'b', 'c'], 2)).toEqual(['a', 'b']);
  });

  it('keeps fields it does not know', () => {
    const future = { ...hen(), hat: 'bonnet' } as Hen;
    expect(cared(future, NOON, TODAY).hen).toMatchObject({ hat: 'bonnet' });
  });

  it('tidies names without spoiling real ones', () => {
    for (const fine of ['Dolly', 'Dolly Parton', 'Zoë', 'José 2', 'Nguyễn', 'दॉली', 'ドリー', '돌리', 'دوللي', 'Dolly 👩‍🌾', '👨‍👩‍👧', '1️⃣', '!!!']) {
      expect(cleanName(fine), fine).toBe(fine);
    }
    // Nothing anyone could see: blanks, a lone joiner, Hangul and braille fillers, soft hyphens, marks on nothing.
    for (const nothing of ['', '   ', '\u200d', '\u3164', '\u115f\u1160', '\u2800\u2800', '\u00ad\u00ad', '\ufeff', '\u0301', '\u202e', '\ud83d']) {
      expect(cleanName(nothing), JSON.stringify(nothing)).toBe('Henrietta');
    }
    expect(cleanName(`D${'\u0301'.repeat(19)}olly`)).toBe('D\u0301\u0301olly');
    expect(cleanName('abc\u202egnp.\u0000exe')).toBe('abcgnp.exe');
    expect(cleanName('x'.repeat(50))).toHaveLength(20);
  });

  it('ages a year a month', () => {
    const born = bornAt(NOON);
    const at = (days: number) => ageOf(born, NOON + days * DAY);
    expect([0, 2, 3, 29, 30, 365].map(at)).toEqual([
      { years: 1, months: 0 }, { years: 1, months: 0 }, { years: 1, months: 1 }, { years: 1, months: 11 },
      { years: 2, months: 0 }, { years: 13, months: 2 },
    ]);
    expect(ageOf(NOON + DAY, NOON)).toEqual({ years: 0, months: 0 });
  });

  it('asks for the time, the day and random numbers instead of finding them itself', () => {
    const code = readFileSync('src/shared-hen.ts', 'utf8').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/Date\.now|new Date|Math\.random|crypto|window|document|localStorage|firebase/);
    expect(code.match(/from '([^']+)'/g)).toEqual(["from './henBreeds'"]);
  });
});

it('suggests only names that fit, and all of them differ', () => {
  expect(HEN_NAMES).toHaveLength(30);
  expect(new Set(HEN_NAMES).size).toBe(HEN_NAMES.length);
  for (const name of HEN_NAMES) expect(cleanName(name)).toBe(name);
  expect([randomHenName(0), randomHenName(0.9999)]).toEqual([HEN_NAMES[0], HEN_NAMES[29]]);
});
