import { ref } from 'vue';
import { breedOf, DEFAULT_BREED, isBreed, type BreedId, type EggColor } from '../henBreeds';

// The pet hen lives in this browser only. Nothing about her is sent to Firebase.

export type Need = 'food' | 'water' | 'love';

export interface Hen {
  name: string;
  breed: BreedId;
  caredAt: Record<Need, number>; // when each need was last topped up, in ms
  eggs: EggColor[];  // every egg she's laid, oldest first
  collected: number; // how many of those are in the carton; the rest are in the grass
  lastEggDay: string | null;
}

export const NEEDS: Need[] = ['food', 'water', 'love'];
export const DEFAULT_NAME = 'Henrietta';
export const MAX_NAME_LENGTH = 20;
export const CARTON_SIZE = 12;

// The pages she wanders. Never the inbox, forms, the flyer or admin.
const BROWSING_PAGES = ['home', 'directory', 'breeder-profile', 'classifieds', 'classified-detail', 'resources'];
export const isHenPage = (routeName: unknown) => BROWSING_PAGES.includes(String(routeName));

// A full need runs out in a day and a half. Nothing bad happens at zero: she only gets grumpy.
const HOUR = 60 * 60 * 1000;
const RUNS_OUT_AFTER = 36 * HOUR;
const CONTENT = 0.6;
const GRUMPY = 0.2;

export const needLevel = (hen: Hen, need: Need, now = Date.now()) =>
  Math.min(1, Math.max(0, 1 - (now - hen.caredAt[need]) / RUNS_OUT_AFTER));

// How long she's had enough for. Well under the time it takes to stop being content, so a wait never
// costs anyone an egg. She can always be petted.
const ENOUGH_FOR: Record<Need, number> = { food: 6 * HOUR, water: 3 * HOUR, love: 0 };

// Milliseconds until she'll take more, or 0 if she will now.
export const readyIn = (hen: Hen, need: Need, now = Date.now()) => {
  const since = now - hen.caredAt[need];
  // Below zero means the device's clock was set back. Don't make them wait for it to catch up.
  return since < 0 ? 0 : Math.max(0, ENOUGH_FOR[need] - since);
};

// "6h", or "45m" in the last hour.
export const shortWait = (ms: number) => {
  const minutes = Math.ceil(ms / 60_000);
  return minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
};

// She arrives a little hungry, so the first visit has something to do.
export const newHen = (name: string, breed: BreedId, now = Date.now()): Hen => {
  const arrived = now - RUNS_OUT_AFTER * 0.65;
  return {
    name: name.trim().slice(0, MAX_NAME_LENGTH) || DEFAULT_NAME,
    breed,
    caredAt: { food: arrived, water: arrived, love: arrived },
    eggs: [],
    collected: 0,
    lastEggDay: null,
  };
};

// Her breed decides the color, except for the odd gold one.
const GOLD_CHANCE = 0.04;

// Tops up one need. Once all three are looked after she lays, at most once a day.
export const careFor = (hen: Hen, need: Need, now = Date.now(), roll = Math.random()) => {
  if (readyIn(hen, need, now) > 0) return { hen, egg: null };
  const cared: Hen = { ...hen, caredAt: { ...hen.caredAt, [need]: now } };
  const today = new Date(now).toDateString();
  if (cared.lastEggDay === today || NEEDS.some(n => needLevel(cared, n, now) < CONTENT)) {
    return { hen: cared, egg: null };
  }
  const egg = roll < GOLD_CHANCE ? 'gold' : breedOf(cared.breed).egg;
  return { hen: { ...cared, eggs: [...cared.eggs, egg], lastEggDay: today }, egg };
};

export const inCarton = (hen: Hen) => hen.eggs.slice(0, hen.collected);
export const inGrass = (hen: Hen) => hen.eggs.slice(hen.collected);

const WANTS: Record<Need, [string, string]> = {
  food: ['could eat.', 'is pecking at your shoelaces.'],
  water: ['is eyeing the water dish.', 'is standing in her empty water dish.'],
  love: ['would allow a scratch.', 'is pretending not to know you.'],
};

// What she's up to, going by whatever she's shortest on.
export const moodOf = (hen: Hen, now = Date.now()): string => {
  const need = NEEDS.reduce((a, b) => (needLevel(hen, b, now) < needLevel(hen, a, now) ? b : a));
  const level = needLevel(hen, need, now);
  if (level >= CONTENT) return `${hen.name} is very pleased with herself.`;
  return `${hen.name} ${WANTS[need][level < GRUMPY ? 1 : 0]}`;
};

const TITLES: [number, string][] = [
  [100, 'Chicken Tycoon'],
  [36, 'Coop Commander'],
  [12, 'Head of the Pecking Order'],
  [6, 'Half-Dozen Hero'],
  [1, 'Egg Finder'],
  [0, 'New Chicken Person'],
];
export const titleFor = (eggs: number) => TITLES.find(([least]) => eggs >= least)![1];

// "5 more eggs to Half-Dozen Hero", or null at the top.
export const nextTitle = (eggs: number): string | null => {
  const next = TITLES.filter(([least]) => least > eggs).pop();
  if (!next) return null;
  const more = next[0] - eggs;
  return `${more} more egg${more === 1 ? '' : 's'} to ${next[1]}`;
};

// The carton being filled. A full one stays on show until the next egg.
export const currentCarton = (eggs: EggColor[]): EggColor[] =>
  eggs.slice(Math.max(0, Math.ceil(eggs.length / CARTON_SIZE) - 1) * CARTON_SIZE);

const STORAGE_KEY = 'pet-hen';
const COLORS: EggColor[] = ['brown', 'tan', 'white', 'cream', 'blue', 'green', 'gold'];

export const parseSaved = (json: string | null): { hen: Hen | null; shooed: boolean } => {
  try {
    const saved = JSON.parse(json ?? '{}');
    const hen = saved?.hen;
    const valid = typeof hen?.name === 'string'
      && NEEDS.every(n => Number.isFinite(hen.caredAt?.[n]))
      && Array.isArray(hen.eggs) && hen.eggs.every((e: EggColor) => COLORS.includes(e));
    // Hens kept before there were breeds were all drawn as Rhode Island Reds.
    const breed = isBreed(hen?.breed) ? hen.breed : DEFAULT_BREED;
    // Eggs used to go straight into the carton.
    const counted = Number.isInteger(hen?.collected) && hen.collected >= 0 && hen.collected <= hen.eggs?.length;
    const collected = counted ? hen.collected : hen?.eggs?.length;
    return { hen: valid ? { ...hen, breed, collected } : null, shooed: saved?.shooed === true };
  } catch {
    return { hen: null, shooed: false };
  }
};

const read = () => {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
};

const saved = parseSaved(read());
const hen = ref<Hen | null>(saved.hen);
const shooed = ref(saved.shooed);
const cardOpen = ref(false);

const save = () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ hen: hen.value, shooed: shooed.value }));
  } catch { /* storage is off or full: she lasts until the page closes */ }
};

// Another tab may have fed her since.
const refresh = () => {
  const latest = read();
  if (latest === null) return;
  ({ hen: hen.value, shooed: shooed.value } = parseSaved(latest));
};

export function usePetHen() {
  return {
    hen,
    shooed,
    cardOpen,
    refresh,
    openCard() {
      refresh();
      cardOpen.value = true;
    },
    adopt(name: string, breed: BreedId) {
      hen.value = newHen(name, breed);
      shooed.value = false;
      save();
    },
    care(need: Need): EggColor | null {
      refresh();
      if (!hen.value) return null;
      const result = careFor(hen.value, need);
      hen.value = result.hen;
      save();
      return result.egg;
    },
    // Picks up the oldest egg in the grass.
    collect(): EggColor | null {
      refresh();
      const egg = hen.value && inGrass(hen.value)[0];
      if (!hen.value || !egg) return null;
      hen.value = { ...hen.value, collected: hen.value.collected + 1 };
      save();
      return egg;
    },
    setShooed(value: boolean) {
      refresh();
      shooed.value = value;
      save();
    },
  };
}
