import { describe, it, expect } from 'vitest';
import {
  careFor, currentCarton, inCarton, inGrass, moodOf, needLevel, newHen, nextTitle, parseSaved, readyIn, shortWait, titleFor,
  type Hen,
} from '../usePetHen';
import { isHenPage } from '../useLazyHen';
import { BREED_IDS, breedOf, randomBreed, withArticle, type BreedId, type EggColor } from '../../henBreeds';

const HOUR = 60 * 60 * 1000;
const NOON = new Date(2027, 0, 4, 12).getTime();
const cared = (hen: Hen, at: number, roll = 0.9) => {
  const fed = careFor(hen, 'food', at, roll);
  const watered = careFor(fed.hen, 'water', at, roll);
  const petted = careFor(watered.hen, 'love', at, roll);
  return { hen: petted.hen, eggs: [fed.egg, watered.egg, petted.egg] };
};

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

  it('lays on the first visit, once all three needs are met', () => {
    expect(cared(newHen('Dolly', 'barred-rock', NOON), NOON).eggs).toEqual([null, null, 'brown']);
  });

  it('lays at most one egg a day', () => {
    const first = cared(newHen('Dolly', 'barred-rock', NOON), NOON).hen;
    expect(cared(first, NOON + 2 * HOUR).eggs).toEqual([null, null, null]);
    expect(cared(first, NOON + 24 * HOUR).eggs).toEqual([null, null, 'brown']);
  });

  it('leaves eggs in the grass until they are collected', () => {
    const { hen } = cared(newHen('Dolly', 'silkie', NOON), NOON);
    expect([inCarton(hen), inGrass(hen)]).toEqual([[], ['cream']]);
    expect(inCarton({ ...hen, collected: 1 })).toEqual(['cream']);
    expect(parseSaved(JSON.stringify({ hen: { ...hen, collected: 9 } })).hen!.collected).toBe(1);
  });

  it('only takes so much at once', () => {
    const { hen } = cared(newHen('Dolly', 'silkie', NOON), NOON);
    const waits = (at: number) => (['food', 'water', 'love'] as const).map(n => shortWait(readyIn(hen, n, at)));
    expect(waits(NOON)).toEqual(['6h', '3h', '0m']);
    expect(waits(NOON + 2.25 * HOUR)).toEqual(['4h', '45m', '0m']);
    expect(careFor(hen, 'food', NOON + 5 * HOUR).hen).toBe(hen);
    expect(careFor(hen, 'food', NOON + 6 * HOUR).hen.caredAt.food).toBe(NOON + 6 * HOUR);
    // The clock was set back.
    expect(readyIn(hen, 'food', NOON - HOUR)).toBe(0);
  });

  it('can still lay the next morning after a late night visit', () => {
    const lateNight = new Date(2027, 0, 4, 23, 30).getTime();
    const { hen } = cared(newHen('Dolly', 'silkie', lateNight), lateNight);
    expect(careFor(hen, 'love', lateNight + HOUR, 0.5).egg).toBe('cream');
  });

  it('gets grumpy but keeps her eggs when left alone for a year', () => {
    const { hen } = cared(newHen('Dolly', 'barred-rock', NOON), NOON);
    const later = NOON + 365 * 24 * HOUR;
    expect(moodOf(hen, NOON)).toBe('Dolly is very pleased with herself.');
    expect(needLevel(hen, 'food', later)).toBe(0);
    expect(moodOf(hen, later)).toBe('Dolly is pecking at your shoelaces.');
    expect(cared(hen, later).hen.eggs).toHaveLength(2);
  });

  it('lays the egg her breed lays, and rarely a gold one', () => {
    const egg = (breed: BreedId, roll: number) => cared(newHen('Dolly', breed, NOON), NOON, roll).eggs[2];
    expect(BREED_IDS.map(id => egg(id, 0.5))).toEqual(BREED_IDS.map(id => breedOf(id).egg));
    expect(egg('ameraucana', 0.5)).toBe('blue');
    expect(egg('ameraucana', 0)).toBe('gold');
  });

  it('can turn out to be any breed', () => {
    expect(BREED_IDS.map((_, i) => randomBreed((i + 0.5) / BREED_IDS.length))).toEqual(BREED_IDS);
    expect([withArticle('Silkie'), withArticle('Olive Egger')]).toEqual(['A Silkie', 'An Olive Egger']);
  });

  it('keeps a hen saved before breeds, as a Rhode Island Red', () => {
    const { name, caredAt, lastEggDay } = newHen('Dolly', 'silkie', NOON);
    const old = { name, caredAt, lastEggDay, eggs: ['brown', 'gold'] };
    expect(parseSaved(JSON.stringify({ hen: old })).hen).toEqual({ ...old, breed: 'rhode-island-red', collected: 2 });
  });

  it('shows a full carton until the next egg starts a new one', () => {
    const eggs = (n: number): EggColor[] => Array(n).fill('brown');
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
    expect(parseSaved(JSON.stringify({ hen, shooed: true }))).toEqual({ hen, shooed: true });
    for (const bad of [null, '', 'null', '{', '{"hen":{"name":"Dolly"}}', JSON.stringify({ hen: { ...hen, eggs: ['purple'] } })]) {
      expect(parseSaved(bad)).toEqual({ hen: null, shooed: false });
    }
  });
});
