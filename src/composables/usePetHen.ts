import { computed, ref, watch } from 'vue';
import { DEFAULT_BREED, type BreedId } from '../henBreeds';
import { careCounts, mainHen, type Flock, type FlockHen } from '../shared-flock';
import { alignDays, arrivingHungry, careFor, cleanName, isContent, keptAt, needLevel, NEEDS, readyIn, type Hen, type Need } from '../shared-hen';
import { useHenAccount } from './useHenAccount';
import { HEN_KEY } from './useLazyHen';

// Where the hen is kept, and how she's described. Logged out she lives in this browser, and the rules in
// shared-hen.ts run here. Saved to an account, the server decides everything (see useHenAccount.ts).
// Whoever uses this shouldn't have to care which it is.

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
  name: cleanName(name),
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

// "1st". Only the top ten are ever shown.
export const placeText = (place: number): string => `${place}${['th', 'st', 'nd', 'rd'][place] ?? 'th'}`;

// Equal hens share a place, and the next one skips: 1, 2, 2, 4. The rows are already in order.
export const placesOf = (rows: { eggs: number; gold: number }[]): number[] =>
  rows.map(row => rows.findIndex(other => other.eggs === row.eggs && other.gold === row.gold) + 1);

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
    saved: hen.saved === true || undefined,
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
const browserHen = ref<Hen | null>(saved.hen);
const shooed = ref(saved.shooed);
const cardOpen = ref(false);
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
    localStorage.setItem(HEN_KEY, toSave({ hen: browserHen.value, shooed: shooed.value, extra }));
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
  browserHen.value = found.hen;
  shooed.value = found.shooed;
  extra = found.extra;
};

// --- Which hen ---
const account = useHenAccount();
const { status, flock } = account;

// A saved hen and her flock's eggs, in the shape the browser keeps its own hen.
const picked = ref(0); // eggs picked up that the server hasn't confirmed yet
// Care the server hasn't answered yet, only so her bars don't wait for it. Nothing is decided by it, and
// it's gone once there's an answer, whatever that is.
const tending = ref<Partial<Record<Need, number>>>({});
let asking = new Set<Need>(); // a new one for each login, so a stuck call doesn't hold up the next person
watch(status, () => {
  picked.value = 0;
  tending.value = {};
  asking = new Set();
});
const view = (from: Flock, [id, saved]: [string, FlockHen]): Hen => ({
  id,
  adoptedAt: keptAt(saved.bornAt),
  name: saved.name,
  breed: saved.breed,
  caredAt: { ...saved.caredAt, ...tending.value },
  eggs: from.eggs.map(egg => egg.color),
  eggDays: from.eggs.map(egg => egg.day),
  collected: Math.min(from.eggs.length, Math.max(from.collected, picked.value)),
  lastEggDay: from.lastEggDay,
});

const onAccount = computed(() => status.value === 'ready' && flock.value !== null);
const hen = computed<Hen | null>(() => {
  if (status.value === 'waiting' || status.value === 'lost') return null;
  const saved = flock.value && mainHen(flock.value);
  if (flock.value && saved) return view(flock.value, saved);
  // If she's been saved, she's on someone's account, and it isn't this one.
  return browserHen.value?.saved ? null : browserHen.value;
});

// Whether it's known which hen to show. Until then, show none.
const present = computed(() => !outdated.value && (status.value === 'signed-out' || status.value === 'ready'));
// Logged in, but it isn't known which hen is theirs. Say so to anyone who'd miss one.
const lost = computed(() => !outdated.value && status.value === 'lost'
  && (account.remembered.value || (browserHen.value !== null && !browserHen.value.saved)));
// Kept, but staying in. A visiting hen can only be shooed.
const roosting = computed(() => hen.value !== null && shooed.value);

const signedOut = computed(() => status.value === 'signed-out');
const canSave = computed(() => status.value === 'ready' && !flock.value && hen.value !== null);
// "Dolly is on your account", for whoever logs out after saving her.
const waitingAtHome = computed(() => (signedOut.value && browserHen.value?.saved ? browserHen.value.name : null));
// A different hen in this browser, who can't be seen while the account's is out.
const leftBehind = computed(() => (onAccount.value && browserHen.value && !browserHen.value.saved ? browserHen.value : null));

// The time by whoever decides.
export const timeNow = () => (onAccount.value ? account.serverNow() : Date.now());

export interface CareResult {
  egg: string | null;
  // 'asking' isn't a no: it takes the server's clock to tell. 'other' is a reason this page doesn't know,
  // from a newer server.
  refused: 'too_soon' | 'asking' | 'moving' | 'failed' | 'other' | null;
  // For a saved hen: what the server made of it. Until then the rest is a good guess.
  later?: Promise<CareResult>;
}

const careOnAccount = (from: Flock, id: string, need: Need): CareResult => {
  const now = timeNow();
  const fine: CareResult = { egg: null, refused: null };
  const sure = account.knowsTime.value;
  const early = readyIn(from.hens[id]!, need, now) > 0;
  if (sure && early) return { egg: null, refused: 'too_soon' };
  // Petting is unlimited, and mostly just for show.
  if (sure && !careCounts(from, id, need, now)) return fine;
  if (asking.has(need)) return need === 'love' ? fine : { egg: null, refused: need in tending.value ? 'too_soon' : 'asking' };
  const mine = asking;
  mine.add(need);
  if (!early) tending.value = { ...tending.value, [need]: now };
  const later = account.send({ action: 'care', hen: id, need }).then((answer): CareResult => {
    mine.delete(need);
    if (mine === asking) {
      const { [need]: _, ...others } = tending.value;
      tending.value = others;
    }
    if (!answer) {
      // No answer, but it has looked again since. Go by what's there.
      const after = flock.value;
      if (after && after.eggs.length > from.eggs.length) return { egg: after.eggs[after.eggs.length - 1]!.color, refused: null };
      const tended = after?.hens[id]?.caredAt[need];
      return tended !== undefined && tended !== from.hens[id]!.caredAt[need] ? fine : { egg: null, refused: 'failed' };
    }
    const laid = answer.events.find(event => event.type === 'laid');
    const { refused } = answer;
    return { egg: laid?.color ?? null, refused: refused === null || refused === 'too_soon' ? refused : 'other' };
  });
  return early ? { egg: null, refused: 'asking', later } : { ...fine, later };
};

// However it's learned that the account's hen is this browser's, remember it, or she'd be offered to
// whoever logs in here next. The answer to a save can get lost after she's been saved.
watch(flock, () => {
  const saved = flock.value && mainHen(flock.value);
  const mine = browserHen.value;
  if (!saved || !mine || mine.saved || saved[1].browserId !== mine.id) return;
  refresh();
  if (browserHen.value?.id !== mine.id) return;
  browserHen.value = { ...browserHen.value, saved: true };
  save();
}, { flush: 'sync' });

// On while she's being copied. Anything done to the browser's hen now would be left behind.
const saving = ref(false);

const saveToAccount = async (): Promise<'saved' | 'other' | 'failed'> => {
  const mine = browserHen.value;
  if (!mine || !canSave.value || saving.value) return 'failed';
  const { id, name, breed, adoptedAt, eggs, eggDays, collected } = mine;
  saving.value = true;
  await account.send({ action: 'save', hen: { id, name, breed, adoptedAt, eggs, eggDays, collected } });
  saving.value = false;
  // By what's there now, not by whether the answer arrived.
  const saved = flock.value && mainHen(flock.value);
  if (!saved) return 'failed';
  // Another device may have gotten there first with a different hen.
  return saved[1].browserId === id ? 'saved' : 'other';
};

export const prefersStillness = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

export function usePetHen() {
  return {
    hen,
    flock,
    shooed,
    roosting,
    cardOpen,
    present,
    lost,
    signedOut,
    onAccount,
    canSave,
    saving,
    waitingAtHome,
    leftBehind,
    // Another tab changed something.
    catchUp() {
      const had = browserHen.value?.saved;
      refresh();
      if (browserHen.value?.saved && !had) account.reload();
    },
    start: account.start,
    saveToAccount,
    openCard() {
      refresh();
      account.reload(); // she may have been looked after on another device
      cardOpen.value = true;
    },
    adopt(name: string, breed: BreedId): Promise<unknown> | null {
      browserHen.value = newHen(name, breed);
      shooed.value = false;
      save();
      // In the browser first, so if saving fails she's still there, with the button to try again.
      return canSave.value ? saveToAccount() : null;
    },
    care(need: Need): CareResult | null {
      const saved = flock.value && mainHen(flock.value);
      if (onAccount.value && flock.value && saved) return careOnAccount(flock.value, saved[0], need);
      if (saving.value) return { egg: null, refused: need === 'love' ? null : 'moving' };
      refresh();
      if (!hen.value) return null;
      const now = Date.now();
      const { hen: cared, egg, refused } = careFor(hen.value, need, { now, day: dayOf(now), random: Math.random });
      if (!refused) {
        browserHen.value = cared;
        save();
      }
      return { egg, refused };
    },
    // Picks up the oldest egg in the grass.
    collect(): string | null {
      if (saving.value) return null;
      if (!onAccount.value) refresh();
      const egg = hen.value && inGrass(hen.value)[0];
      if (!hen.value || !egg) return null;
      const collected = hen.value.collected + 1;
      if (onAccount.value) {
        picked.value = collected;
        account.send({ action: 'collect', collected }).then(answer => { if (!answer) picked.value = 0; });
      } else {
        browserHen.value = { ...hen.value, collected };
        save();
      }
      return egg;
    },
    setBoard: (on: boolean) => account.send(on ? { action: 'joinBoard', showName: true } : { action: 'leaveBoard' }),
    setShooed(value: boolean) {
      refresh();
      shooed.value = value;
      save();
    },
  };
}
