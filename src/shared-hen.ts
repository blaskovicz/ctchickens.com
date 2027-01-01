// The pet hen's rules: when she's hungry, when she'll eat, when she lays, and how old she is.
//
// Shared with Cloud Functions: functions/scripts/prebuild.js copies this file and henBreeds.ts into
// functions/src. So nothing in here may use the browser, Firebase, the clock, random numbers or the
// device's time zone. All of that is passed in. The functions compile for ES2021, which leaves out
// newer features such as Object.hasOwn and .at().

import { breedOf } from './henBreeds';

export type Need = 'food' | 'water' | 'love';
export const NEEDS: Need[] = ['food', 'water', 'love'];

// Breeds and egg colors are plain strings here, because a newer version of the site may have saved one
// this code has never heard of. Any field this code doesn't know is carried along too.
export interface Hen {
  id: string;
  adoptedAt: number; // ms
  name: string;
  breed: string;
  caredAt: Record<Need, number>; // when each need was last topped up, in ms
  eggs: string[];    // every egg she's laid, oldest first
  // The day each of those was laid. It isn't inside the eggs because tabs still running the first
  // version only understand plain colors. They also add eggs without a day, so it can have gaps.
  eggDays: (string | null)[];
  collected: number; // how many eggs are in the carton; the rest are in the grass
  lastEggDay: string | null; // YYYY-MM-DD
  // In a browser: she's been copied to someone's account. In here and not beside her, so it goes when
  // she does.
  saved?: boolean;
}

export const DEFAULT_NAME = 'Henrietta';
export const MAX_NAME_LENGTH = 20;

// Takes out what can't be seen or would upset the page around it, and never cuts an emoji in half. The
// joiner (200d) stays, because it holds some emoji together.
const UNSEEN = /(?!\u200d)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]|[\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0]/gu;
const PILED_UP = /(\p{M}{2})\p{M}+/gu; // accents stacked to spill over the lines around them
export const cleanName = (name: string): string => {
  const seen = name.replace(UNSEEN, '').replace(PILED_UP, '$1').trim();
  let short = '';
  for (const character of seen) {
    if (short.length + character.length > MAX_NAME_LENGTH) break;
    short += character;
  }
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(short) ? short.trim() : DEFAULT_NAME;
};

// What the rules need from outside. The day is passed in because it isn't the same everywhere.
export interface Moment {
  now: number; // ms
  day: string; // YYYY-MM-DD
  random: () => number;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// A full need runs out in a day and a half. Nothing bad happens at zero: she only gets grumpy.
const RUNS_OUT_AFTER = 36 * HOUR;
const CONTENT = 0.6;

type Cared = Pick<Hen, 'caredAt'>;

export const needLevel = (hen: Cared, need: Need, now: number) =>
  Math.min(1, Math.max(0, 1 - (now - hen.caredAt[need]) / RUNS_OUT_AFTER));

export const isContent = (hen: Cared, now: number) => NEEDS.every(need => needLevel(hen, need, now) >= CONTENT);

// How long she's had enough for. Well under the time it takes to stop being content, so a wait never
// costs anyone an egg. She can always be petted.
const ENOUGH_FOR: Record<Need, number> = { food: 6 * HOUR, water: 3 * HOUR, love: 0 };

// Milliseconds until she'll take more, or 0 if she will now.
export const readyIn = (hen: Cared, need: Need, now: number) => {
  const since = now - hen.caredAt[need];
  // Below zero means the clock was set back. Don't make them wait for it to catch up.
  return since < 0 ? 0 : Math.max(0, ENOUGH_FOR[need] - since);
};

// She arrives a little hungry, so the first visit has something to do.
export const arrivingHungry = (now: number): Record<Need, number> => {
  const at = now - RUNS_OUT_AFTER * 0.65;
  return { food: at, water: at, love: at };
};

// Whether she can lay right now: looked after, and not yet today. Any new reason not to goes here.
export const canLay = (hen: Cared & Pick<Hen, 'lastEggDay'>, { now, day }: Pick<Moment, 'now' | 'day'>) =>
  hen.lastEggDay !== day && isContent(hen, now);

// Her breed decides the color, except for the odd gold one.
const GOLD_CHANCE = 0.04;
export const eggColor = (breed: string, random: Moment['random']): string =>
  random() < GOLD_CHANCE ? 'gold' : breedOf(breed).egg;

// Fills the gaps, so that each day lines up with its egg.
export const alignDays = (days: (string | null)[], eggs: number): (string | null)[] =>
  Array.from({ length: eggs }, (_, i) => days[i] ?? null);

export interface Cares { hen: Hen; egg: string | null; refused: 'too_soon' | null }

// Tops up one need. Once all three are looked after she lays, at most once a day.
export const careFor = (hen: Hen, need: Need, moment: Moment): Cares => {
  const { now, day, random } = moment;
  if (readyIn(hen, need, now) > 0) return { hen, egg: null, refused: 'too_soon' };
  const cared: Hen = { ...hen, caredAt: { ...hen.caredAt, [need]: now } };
  if (!canLay(cared, moment)) return { hen: cared, egg: null, refused: null };
  const egg = eggColor(cared.breed, random);
  return {
    hen: {
      ...cared,
      eggs: [...cared.eggs, egg],
      eggDays: [...alignDays(cared.eggDays, cared.eggs.length), day],
      lastEggDay: day,
    },
    egg,
    refused: null,
  };
};

// About a month with someone is a year for her. She's one when she wanders in.
const HER_YEAR = 30 * DAY;
export const bornAt = (adoptedAt: number) => adoptedAt - HER_YEAR;
export const keptAt = (born: number) => born + HER_YEAR;

export const ageOf = (born: number, now: number) => {
  const months = Math.floor((Math.max(0, now - born) / HER_YEAR) * 12);
  return { years: Math.floor(months / 12), months: months % 12 };
};
