import { computed, ref } from 'vue';
import { DEFAULT_BREED, type BreedId } from '../henBreeds';
import { alignDays, arrivingHungry, careFor, isContent, needLevel, NEEDS, type Cares, type Hen, type Need } from '../shared-hen';
import { HEN_KEY } from './useLazyHen';

// The pet hen lives in this browser only. Nothing about her is sent to Firebase. Her rules are in
// shared-hen.ts. This is where she's kept, and how she's described.

export const DEFAULT_NAME = 'Henrietta';
export const MAX_NAME_LENGTH = 20;
export const CARTON_SIZE = 12;

const DAY = 24 * 60 * 60 * 1000;
const GRUMPY = 0.2;

// "6h", or "45m" in the last hour.
export const shortWait = (ms: number) => {
  const minutes = Math.ceil(ms / 60_000);
  return minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
};

// randomUUID is missing on older phones.
const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

// By this device's clock and time zone.
export const dayOf = (at: number) => {
  const date = new Date(at);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
};

export const newHen = (name: string, breed: BreedId, now = Date.now()): Hen => ({
  id: newId(),
  adoptedAt: now,
  name: name.trim().slice(0, MAX_NAME_LENGTH) || DEFAULT_NAME,
  breed,
  caredAt: arrivingHungry(now),
  eggs: [],
  eggDays: [],
  collected: 0,
  lastEggDay: null,
});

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
  if (isContent(hen, now)) return `${hen.name} is very pleased with herself.`;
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

// "1 year old", or "1 year, 3 months old".
export const ageText = ({ years, months }: { years: number; months: number }): string => {
  const parts: [number, string][] = [[years, 'year'], [months, 'month']];
  const said = parts.filter(([n]) => n > 0).map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`);
  return said.length ? `${said.join(', ')} old` : 'Brand new';
};

// "5 more eggs to Half-Dozen Hero", or null at the top.
export const nextTitle = (eggs: number): string | null => {
  const next = TITLES.filter(([least]) => least > eggs).pop();
  if (!next) return null;
  const more = next[0] - eggs;
  return `${more} more egg${more === 1 ? '' : 's'} to ${next[1]}`;
};

// The carton being filled. A full one stays on show until the next egg.
export const currentCarton = (eggs: string[]): string[] =>
  eggs.slice(Math.max(0, Math.ceil(eggs.length / CARTON_SIZE) - 1) * CARTON_SIZE);

// --- Saving ---
// The rule: never save over something this code doesn't understand. An old tab can still be open after
// the site changes, and must not wipe what a newer one saved.
//
// Raise this only for a change older code would get wrong, like a flock instead of one hen. A new breed,
// egg color or field doesn't need it.
export const SAVE_VERSION = 1;

interface Saved {
  hen: Hen | null;
  shooed: boolean;
  extra: Record<string, unknown>; // fields this code doesn't know
  newer: boolean;   // saved by a version of the site this code can't follow
  damaged: boolean; // there was a hen, but she can't be read
}

// Each egg's day, lined up with the eggs. The newest one's is known even if it was laid by a tab that
// doesn't save days.
const readEggDays = (days: unknown, eggs: number, lastEggDay: string | null) => {
  const read = alignDays(Array.isArray(days) ? days.map(readDay) : [], eggs);
  if (eggs > 0) read[eggs - 1] ??= lastEggDay;
  return read;
};

const readDay = (day: unknown): string | null => {
  if (typeof day !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const at = Date.parse(day); // "Fri Jan 01 2027", before saves had versions
  return Number.isNaN(at) ? null : dayOf(at);
};

const readHen = (hen: any, now: number): Hen | null => {
  const readable = typeof hen?.name === 'string'
    && NEEDS.every(n => Number.isFinite(hen.caredAt?.[n]))
    && Array.isArray(hen.eggs) && hen.eggs.every((egg: unknown) => typeof egg === 'string');
  if (!readable) return null;
  const lastEggDay = readDay(hen.lastEggDay);
  const counted = Number.isInteger(hen.collected) && hen.collected >= 0 && hen.collected <= hen.eggs.length;
  return {
    ...hen,
    // The rest fills in what the first hens were saved without.
    id: typeof hen.id === 'string' ? hen.id : newId(),
    adoptedAt: Number.isFinite(hen.adoptedAt) ? hen.adoptedAt : now - hen.eggs.length * DAY,
    breed: typeof hen.breed === 'string' ? hen.breed : DEFAULT_BREED,
    collected: counted ? hen.collected : hen.eggs.length,
    lastEggDay,
    eggDays: readEggDays(hen.eggDays, hen.eggs.length, lastEggDay),
  };
};

export const parseSaved = (json: string | null, now = Date.now()): Saved => {
  let saved: any = null;
  try { saved = JSON.parse(json ?? 'null'); } catch { /* not readable, so the same as nothing saved */ }
  const { v, hen: savedHen, shooed, ...extra } = saved && typeof saved === 'object' ? saved : {};
  const newer = typeof v === 'number' && v > SAVE_VERSION;
  const hen = newer ? null : readHen(savedHen, now);
  return { hen, shooed: shooed === true, extra, newer, damaged: !newer && !hen && !!savedHen };
};

export const toSave = ({ hen, shooed, extra }: Pick<Saved, 'hen' | 'shooed' | 'extra'>) =>
  JSON.stringify({ ...extra, v: SAVE_VERSION, hen, shooed });

const read = () => {
  try { return localStorage.getItem(HEN_KEY); } catch { return null; }
};

const saved = parseSaved(read());
const hen = ref<Hen | null>(saved.hen);
const shooed = ref(saved.shooed);
const cardOpen = ref(false);
// Kept, but staying in. A visiting hen can only be shooed.
const roosting = computed(() => hen.value !== null && shooed.value);
// This tab is out of date. She stays away, untouched, until the page is reloaded.
const outdated = ref(saved.newer);
let extra = saved.extra;
let saveFailed = false;

const save = () => {
  const latest = read();
  const found = parseSaved(latest);
  if (found.newer) {
    outdated.value = true;
    return;
  }
  try {
    // Keep a copy, in case she can be rescued.
    if (found.damaged) localStorage.setItem(`${HEN_KEY}-damaged`, latest!);
    localStorage.setItem(HEN_KEY, toSave({ hen: hen.value, shooed: shooed.value, extra }));
    saveFailed = false;
  } catch {
    saveFailed = true; // storage is off or full: she lasts until the page closes
  }
};

// Another tab may have fed her since.
const refresh = () => {
  const latest = read();
  // After a failed save, what's stored is older than what's here.
  if (latest === null || saveFailed) return;
  const found = parseSaved(latest);
  if (found.newer) {
    outdated.value = true;
    return;
  }
  hen.value = found.hen;
  shooed.value = found.shooed;
  extra = found.extra;
};

export const prefersStillness = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function usePetHen() {
  return {
    hen,
    shooed,
    roosting,
    cardOpen,
    outdated,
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
    care(need: Need): Cares | null {
      refresh();
      if (!hen.value) return null;
      const now = Date.now();
      const result = careFor(hen.value, need, { now, day: dayOf(now), random: Math.random });
      if (result.refused) return result;
      hen.value = result.hen;
      save();
      return result;
    },
    // Picks up the oldest egg in the grass.
    collect(): string | null {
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
