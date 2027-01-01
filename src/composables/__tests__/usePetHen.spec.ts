import { describe, it, expect, vi } from 'vitest';
import {
  ageText, currentCarton, dayOf, inCarton, inGrass, moodOf, newHen, nextTitle, parseSaved, shortWait, titleFor, toSave,
} from '../usePetHen';
import { careFor, NEEDS, readyIn, type Hen } from '../../shared-hen';
import { isHenPage } from '../useLazyHen';
import { BREED_IDS, breedOf, randomBreed, withArticle } from '../../henBreeds';

vi.mock('../useHenAccount', async () => (await import('../../__tests__/fake-hen-account')).makeFakeAccount());

const HOUR = 60 * 60 * 1000;
const NOON = new Date(2027, 0, 4, 12).getTime();
const moment = (now: number, roll = 0.9) => ({ now, day: dayOf(now), random: () => roll });
const cared = (hen: Hen, at: number) => NEEDS.reduce((h, need) => careFor(h, need, moment(at)).hen, hen);

describe('usePetHen', () => {
  it('wanders the browsing pages only', () => {
    expect(['home', 'directory', 'breeder-profile', 'resources'].every(isHenPage)).toBe(true);
    expect(['inbox', 'get-listed', 'classified-new', 'farm-flyer', 'admin-inbox', undefined].some(isHenPage)).toBe(false);
  });

  it('names her Henrietta if you leave it blank', () => {
    expect(newHen('  ', 'silkie').name).toBe('Henrietta');
    expect(newHen(' Dolly ', 'silkie').name).toBe('Dolly');
    expect(newHen('x'.repeat(50), 'silkie').name).toHaveLength(20);
  });

  it('leaves eggs in the grass until they are collected', () => {
    const hen = cared(newHen('Dolly', 'silkie', NOON), NOON);
    expect([inCarton(hen), inGrass(hen)]).toEqual([[], ['cream']]);
    expect(inCarton({ ...hen, collected: 1 })).toEqual(['cream']);
    expect(parseSaved(JSON.stringify({ hen: { ...hen, collected: 9 } })).hen!.collected).toBe(1);
  });

  it('gets grumpy but keeps her eggs when left alone for a year', () => {
    const hen = cared(newHen('Dolly', 'barred-rock', NOON), NOON);
    const later = NOON + 365 * 24 * HOUR;
    expect(moodOf(hen, NOON)).toBe('Dolly is very pleased with herself.');
    expect(moodOf(hen, later)).toBe('Dolly is pecking at your shoelaces.');
    expect(cared(hen, later).eggs).toHaveLength(2);
  });

  it('can turn out to be any breed', () => {
    expect(BREED_IDS.map((_, i) => randomBreed((i + 0.5) / BREED_IDS.length))).toEqual(BREED_IDS);
    expect([withArticle('Silkie'), withArticle('Olive Egger')]).toEqual(['A Silkie', 'An Olive Egger']);
  });

  it('keeps a hen saved before breeds, as a Rhode Island Red', () => {
    const { name, caredAt, lastEggDay } = newHen('Dolly', 'silkie', NOON);
    const old = { name, caredAt, lastEggDay, eggs: ['brown', 'gold'] };
    expect(parseSaved(JSON.stringify({ hen: old }), NOON).hen).toEqual({
      ...old, breed: 'rhode-island-red', collected: 2, id: expect.any(String), adoptedAt: NOON - 48 * HOUR, eggDays: [null, lastEggDay],
    });
  });

  it('shows a full carton until the next egg starts a new one', () => {
    const eggs = (n: number): string[] => Array(n).fill('brown');
    expect([0, 1, 12, 13, 24].map(n => currentCarton(eggs(n)).length)).toEqual([0, 1, 12, 1, 12]);
  });

  it('gives out titles', () => {
    expect([0, 1, 11, 12, 500].map(titleFor)).toEqual([
      'New Chicken Person', 'Egg Finder', 'Half-Dozen Hero', 'Head of the Pecking Order', 'Chicken Tycoon',
    ]);
    expect([0, 1, 11, 12, 100].map(nextTitle)).toEqual([
      '1 more egg to Egg Finder', '5 more eggs to Half-Dozen Hero', '1 more egg to Head of the Pecking Order',
      '24 more eggs to Coop Commander', null,
    ]);
  });

  it('starts over if what was saved is damaged', () => {
    const hen = newHen('Dolly', 'barred-rock', NOON);
    for (const bad of ['{"hen":{"name":"Dolly"}}', JSON.stringify({ hen: { ...hen, eggs: [7] } })]) {
      expect(parseSaved(bad)).toMatchObject({ hen: null, newer: false, damaged: true });
    }
    for (const nothing of [null, '', 'null', '{', '[]', '7', '{}']) {
      expect(parseSaved(nothing)).toMatchObject({ hen: null, shooed: false, newer: false, damaged: false });
    }
  });

  it('saves and reads back the same hen', () => {
    const hen = cared(newHen('Dolly', 'barred-rock', NOON), NOON);
    const json = toSave({ hen, shooed: true, extra: {} });
    expect(JSON.parse(json)).toMatchObject({ v: 1, hen: { adoptedAt: NOON, lastEggDay: '2027-01-04' } });
    expect(parseSaved(json)).toMatchObject({ hen, shooed: true });
  });

  it('carries along breeds, colors and fields from a newer version', () => {
    const future = {
      v: 1, shooed: false, hat: 'bonnet',
      hen: { ...newHen('Dolly', 'silkie', NOON), breed: 'easter-egger', eggs: ['purple'], eggDays: ['2027-01-03'], collected: 1, age: 3 },
    };
    const found = parseSaved(JSON.stringify(future));
    // A day later, so she takes it.
    const fed = careFor(found.hen!, 'food', moment(NOON + 24 * HOUR)).hen;
    expect(JSON.parse(toSave({ ...found, hen: fed }))).toEqual({
      ...future, hen: { ...future.hen, caredAt: { ...future.hen.caredAt, food: NOON + 24 * HOUR } },
    });
    expect(breedOf('easter-egger').name).toBe('Rhode Island Red');
  });

  it('leaves a save it cannot follow alone', () => {
    expect(parseSaved('{"v":2,"hens":[{"name":"Dolly"}]}')).toMatchObject({ hen: null, newer: true, damaged: false });
  });

  it('reads the day of the last egg the way it was first saved', () => {
    const hen = { ...newHen('Dolly', 'silkie', NOON), lastEggDay: new Date(NOON).toDateString() };
    expect(parseSaved(JSON.stringify({ hen })).hen!.lastEggDay).toBe('2027-01-04');
  });

  it('keeps the day of each egg, and knows the newest one even if an old tab laid it', () => {
    const base = { ...newHen('Dolly', 'silkie', NOON), lastEggDay: '2027-01-04' };
    const days = (over: object) => parseSaved(JSON.stringify({ v: 1, hen: { ...base, ...over } })).hen!.eggDays;
    expect(days({ eggs: ['cream', 'gold'], eggDays: ['2027-01-03', '2027-01-04'] })).toEqual(['2027-01-03', '2027-01-04']);
    // Saved before there were days, then by an old tab after a new one, then with nonsense.
    expect(days({ eggs: ['cream', 'gold'], eggDays: undefined })).toEqual([null, '2027-01-04']);
    expect(days({ eggs: ['cream', 'gold', 'cream'], eggDays: ['2027-01-01'] })).toEqual(['2027-01-01', null, '2027-01-04']);
    expect(days({ eggs: ['cream'], eggDays: [7, 'x', null] })).toEqual(['2027-01-04']);
    expect(days({ eggs: [], eggDays: 'nope' })).toEqual([]);
  });

  it('says her age and how long to wait', () => {
    expect([[1, 0], [1, 1], [2, 11], [0, 3], [0, 0]].map(([years, months]) => ageText({ years: years!, months: months! }))).toEqual([
      '1 year old', '1 year, 1 month old', '2 years, 11 months old', '3 months old', 'Brand new',
    ]);
    const hen = cared(newHen('Dolly', 'silkie', NOON), NOON);
    expect(shortWait(readyIn(hen, 'food', NOON))).toBe('6h');
    expect(shortWait(readyIn(hen, 'water', NOON + 2.25 * HOUR))).toBe('45m');
  });
});
