import { describe, it, expect } from 'vitest';
import {
  careFor, currentCarton, isHenPage, moodOf, needLevel, newHen, parseSaved, titleFor,
  type EggColor, type Hen,
} from '../usePetHen';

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
    expect(newHen('  ').name).toBe('Henrietta');
    expect(newHen(' Dolly ').name).toBe('Dolly');
    expect(newHen('x'.repeat(50)).name).toHaveLength(20);
  });

  it('lays on the first visit, once all three needs are met', () => {
    expect(cared(newHen('Dolly', NOON), NOON).eggs).toEqual([null, null, 'brown']);
  });

  it('lays at most one egg a day', () => {
    const first = cared(newHen('Dolly', NOON), NOON).hen;
    expect(cared(first, NOON + 2 * HOUR).eggs).toEqual([null, null, null]);
    expect(cared(first, NOON + 24 * HOUR).eggs).toEqual([null, null, 'brown']);
  });

  it('gets grumpy but keeps her eggs when left alone for a year', () => {
    const { hen } = cared(newHen('Dolly', NOON), NOON);
    const later = NOON + 365 * 24 * HOUR;
    expect(moodOf(hen, NOON)).toBe('Dolly is very pleased with herself.');
    expect(needLevel(hen, 'food', later)).toBe(0);
    expect(moodOf(hen, later)).toBe('Dolly is pecking at your shoelaces.');
    expect(cared(hen, later).hen.eggs).toHaveLength(2);
  });

  it('lays the odd colored egg, and rarely a gold one', () => {
    const egg = (roll: number) => cared(newHen('Dolly', NOON), NOON, roll).eggs[2];
    expect([0, 0.1, 0.3, 0.5].map(egg)).toEqual(['gold', 'green', 'blue', 'brown']);
  });

  it('shows a full carton until the next egg starts a new one', () => {
    const eggs = (n: number): EggColor[] => Array(n).fill('brown');
    expect([0, 1, 12, 13, 24].map(n => currentCarton(eggs(n)).length)).toEqual([0, 1, 12, 1, 12]);
  });

  it('gives out titles', () => {
    expect([0, 1, 11, 12, 500].map(titleFor)).toEqual([
      'New Chicken Person', 'Egg Finder', 'Half-Dozen Hero', 'Head of the Pecking Order', 'Chicken Tycoon',
    ]);
  });

  it('starts over if what was saved is damaged', () => {
    const hen = newHen('Dolly', NOON);
    expect(parseSaved(JSON.stringify({ hen, shooed: true }))).toEqual({ hen, shooed: true });
    for (const bad of [null, '', 'null', '{', '{"hen":{"name":"Dolly"}}', JSON.stringify({ hen: { ...hen, eggs: ['purple'] } })]) {
      expect(parseSaved(bad)).toEqual({ hen: null, shooed: false });
    }
  });
});
