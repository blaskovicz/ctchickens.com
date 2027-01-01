// A member's saved hen: everything the server decides, as one plain function.
//
// Shared with Cloud Functions, like shared-hen.ts, and under the same rules: no browser, no Firebase,
// no clock and no random numbers of its own. The server runs playFlock and its answer is final. The
// browser uses the rest to draw the flock and to guess what a button will do.
//
// Assume anyone can call the server directly with anything. See specs/20270101_hen-flock.

import { BREED_IDS, breedOf, DEFAULT_BREED, isBreed } from './henBreeds';
import {
  arrivingHungry, bornAt, canLay, cleanName, eggColor, NEEDS, readyIn, type Moment, type Need,
} from './shared-hen';

export interface FlockHen {
  name: string;
  breed: string;
  bornAt: number;   // ms
  joinedAt: number; // ms
  browserId: string | null; // the ID she had in a browser, only to recognize a retry. Anyone can change it
  caredAt: Record<Need, number>;
}

export interface FlockEgg {
  color: string;
  day: string | null; // null for some that came from a browser
  hen: string;
}

export interface Flock {
  v: number;
  rev: number; // goes up with every change
  hens: Record<string, FlockHen>;
  eggs: FlockEgg[]; // oldest first. The first `brought` came from a browser and can't be trusted
  brought: number;
  collected: number;
  lastEggDay: string | null;
  months: Record<string, { eggs: number; gold: number }>; // only eggs laid on the account
  // owner is who the board says she belongs to, like "Ann B.". Only set by joining, which asks first.
  board: { on: boolean; id: string | null; owner: string | null; hidden: boolean; announced: boolean };
}

// What the browser sends of its own hen. None of it is trusted.
export interface BroughtHen {
  id: string;
  name: string;
  breed: string;
  adoptedAt: number;
  eggs: string[];
  eggDays: (string | null)[];
  collected: number;
}

export type FlockAction =
  | { action: 'save'; hen: BroughtHen }
  | { action: 'care'; hen: string; need: Need }
  | { action: 'collect'; collected: number }
  // showName: from a page that told them their name will show. rev: the flock they were looking at.
  | { action: 'joinBoard'; showName: true; rev?: number }
  | { action: 'leaveBoard' };

export type Refusal = 'no_hen' | 'too_soon';

export type FlockEvent =
  | { type: 'saved' }
  | { type: 'laid'; color: string }
  | { type: 'joined'; first: boolean };

export interface Played {
  // Always what's true now. Save it whenever it's a different object, even if the action was refused.
  flock: Flock | null;
  events: FlockEvent[];
  refused: Refusal | null;
  readyIn: number; // ms, for too_soon
}

export interface FlockMoment extends Moment {
  newId: () => string;
  owner: string | null; // from their login, never from the browser. Only needed to join the board
}

export interface BoardRow {
  owner: string | null; // null if they joined before the board showed people, or have no name it can use
  hens: { name: string; breed: string }[];
  eggs: number;
  gold: number;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// The first day anyone could have kept a hen.
const FIRST_DAY = '2027-01-01';
const FIRST_MOMENT = Date.UTC(2027, 0, 1, 5); // midnight in Connecticut

// en-CA writes YYYY-MM-DD. The same as todayInConnecticut in shared-membership.ts, which her code in
// the browser can't import without splitting it into a file with another name (see main.ts).
const CONNECTICUT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
export const connecticutDay = (now: number): string => CONNECTICUT.format(now);
export const monthOf = (day: string): string => day.slice(0, 7);

const owns = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY;
const isDay = (day: unknown): day is string =>
  typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(dayNumber(day));

// --- Reading what was sent ---

export class BadRequest extends Error {}

const LONGEST = { id: 64, name: 200, breed: 40, color: 20, eggs: 2_000 };

const fields = (value: unknown, allowed: string[]): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new BadRequest('Expected an object.');
  const unknown = Object.keys(value).find(key => !allowed.includes(key));
  if (unknown !== undefined) throw new BadRequest('Unknown field.');
  return value as Record<string, unknown>;
};
const text = (value: unknown, longest: number): string => {
  if (typeof value !== 'string' || value.length > longest) throw new BadRequest('Expected shorter text.');
  return value;
};
const whole = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new BadRequest('Expected a whole number.');
  return value;
};
const list = (value: unknown, longest: number): unknown[] => {
  if (!Array.isArray(value) || value.length > longest) throw new BadRequest('Expected a shorter list.');
  return value;
};

// Checks a request before anything is read. Throws BadRequest, which is a bug or an attack, not a refusal.
export const readAction = (sent: unknown): FlockAction => {
  const action = typeof sent === 'object' && sent !== null ? (sent as { action?: unknown }).action : undefined;
  switch (action) {
    case 'save': {
      const { hen } = fields(sent, ['action', 'hen']);
      const h = fields(hen, ['id', 'name', 'breed', 'adoptedAt', 'eggs', 'eggDays', 'collected']);
      if (typeof h.adoptedAt !== 'number' || !Number.isFinite(h.adoptedAt)) throw new BadRequest('Expected a time.');
      return {
        action,
        hen: {
          id: text(h.id, LONGEST.id),
          name: text(h.name, LONGEST.name),
          breed: text(h.breed, LONGEST.breed),
          adoptedAt: h.adoptedAt,
          eggs: list(h.eggs, LONGEST.eggs).map(egg => text(egg, LONGEST.color)),
          eggDays: list(h.eggDays, LONGEST.eggs).map(day => (isDay(day) ? day : null)),
          collected: whole(h.collected),
        },
      };
    }
    case 'care': {
      const { hen, need } = fields(sent, ['action', 'hen', 'need']);
      if (!NEEDS.includes(need as Need)) throw new BadRequest('Unknown need.');
      return { action, hen: text(hen, LONGEST.id), need: need as Need };
    }
    case 'collect':
      return { action, collected: whole(fields(sent, ['action', 'collected']).collected) };
    case 'joinBoard': {
      const { showName, rev } = fields(sent, ['action', 'showName', 'rev']);
      if (showName !== true) throw new BadRequest('Expected them to agree to show their name.');
      return rev === undefined ? { action, showName } : { action, showName, rev: whole(rev) };
    }
    case 'leaveBoard':
      fields(sent, ['action']);
      return { action };
    default:
      throw new BadRequest('Unknown action.');
  }
};

// --- Playing ---

// Fills in what an older flock was saved without, and keeps what this code doesn't know.
export const readFlock = (saved: unknown): Flock | null => {
  if (typeof saved !== 'object' || saved === null) return null;
  const s = saved as Partial<Flock>;
  return {
    ...s,
    v: s.v ?? 1,
    rev: s.rev ?? 0,
    hens: s.hens ?? {},
    eggs: s.eggs ?? [],
    brought: s.brought ?? 0,
    collected: s.collected ?? 0,
    lastEggDay: s.lastEggDay ?? null,
    months: s.months ?? {},
    board: { on: false, id: null, owner: null, hidden: false, announced: false, ...s.board },
  };
};

// The only time anything from a browser is believed, so it's cut down to what's possible. Nothing here
// refuses, because people can't fix a hen they already have.
const moveIn = (sent: BroughtHen, { now, day, newId }: FlockMoment): Flock => {
  const breed = isBreed(sent.breed) ? sent.breed : DEFAULT_BREED;
  const colors = new Set<string>([...BREED_IDS.map(id => breedOf(id).egg), 'gold']);
  // One egg a day, counting the first day and today, and one more for time zones ahead of Connecticut.
  const most = Math.max(0, dayNumber(day) - dayNumber(FIRST_DAY) + 2);
  const dropped = Math.max(0, sent.eggs.length - most);
  const id = newId();
  const eggs = sent.eggs.slice(dropped).map((color, i): FlockEgg => {
    const laid = sent.eggDays[i + dropped] ?? null;
    return {
      color: colors.has(color) ? color : breedOf(breed).egg,
      day: laid !== null && laid >= FIRST_DAY && dayNumber(laid) <= dayNumber(day) + 1 ? laid : null,
      hen: id,
    };
  });
  return {
    v: 1,
    rev: 0,
    hens: {
      [id]: {
        name: cleanName(sent.name),
        breed,
        bornAt: bornAt(Math.min(now, Math.max(FIRST_MOMENT, sent.adoptedAt))),
        joinedAt: now,
        browserId: sent.id,
        caredAt: arrivingHungry(now),
      },
    },
    eggs,
    brought: eggs.length,
    collected: Math.min(eggs.length, Math.max(0, sent.collected - dropped)),
    lastEggDay: null,
    months: {},
    board: { on: false, id: null, owner: null, hidden: false, announced: false },
  };
};

// Petting is never refused, but it's saved only about once an hour unless it earns an egg.
const PETTING_LASTS = HOUR;

const pettingCounts = (flock: Flock, hen: FlockHen, now: number, day: string) => {
  const since = now - hen.caredAt.love;
  return since < 0 || since >= PETTING_LASTS
    || canLay({ caredAt: { ...hen.caredAt, love: now }, lastEggDay: flock.lastEggDay }, { now, day });
};

// Whether the server needs to hear about this, or it's only for show.
export const careCounts = (flock: Flock, henId: string, need: Need, now: number): boolean =>
  need !== 'love' || (owns(flock.hens, henId) && pettingCounts(flock, flock.hens[henId]!, now, connecticutDay(now)));

export const playFlock = (flock: Flock | null, sent: FlockAction, moment: FlockMoment): Played => {
  const { now, day, random, newId, owner } = moment;
  const answer = (next: Flock | null, events: FlockEvent[] = []): Played => ({
    flock: next && next !== flock ? { ...next, rev: next.rev + 1 } : next, events, refused: null, readyIn: 0,
  });
  const refuse = (refused: Refusal, wait = 0): Played => ({ flock, events: [], refused, readyIn: wait });

  if (sent.action === 'save') return flock ? answer(flock) : answer(moveIn(sent.hen, moment), [{ type: 'saved' }]);
  if (!flock) return refuse('no_hen');

  switch (sent.action) {
    case 'care': {
      if (!owns(flock.hens, sent.hen)) return refuse('no_hen');
      const hen = flock.hens[sent.hen]!;
      const wait = readyIn(hen, sent.need, now);
      if (wait > 0) return refuse('too_soon', wait);
      if (sent.need === 'love' && !pettingCounts(flock, hen, now, day)) return answer(flock);

      const cared = { ...hen, caredAt: { ...hen.caredAt, [sent.need]: now } };
      const next = { ...flock, hens: { ...flock.hens, [sent.hen]: cared } };
      if (!canLay({ caredAt: cared.caredAt, lastEggDay: flock.lastEggDay }, moment)) return answer(next);

      const color = eggColor(cared.breed, random);
      const month = monthOf(day);
      const tally = flock.months[month] ?? { eggs: 0, gold: 0 };
      return answer({
        ...next,
        eggs: [...flock.eggs, { color, day, hen: sent.hen }],
        lastEggDay: day,
        months: { ...flock.months, [month]: { eggs: tally.eggs + 1, gold: tally.gold + (color === 'gold' ? 1 : 0) } },
      }, [{ type: 'laid', color }]);
    }
    case 'collect': {
      const collected = Math.min(flock.eggs.length, Math.max(flock.collected, sent.collected));
      return answer(collected === flock.collected ? flock : { ...flock, collected });
    }
    case 'joinBoard': {
      if (flock.board.on) return answer(flock);
      // Sent before something else happened, and only landed now. They may have left since.
      if (sent.rev !== undefined && sent.rev !== flock.rev) return answer(flock);
      const first = !flock.board.announced;
      return answer({ ...flock, board: { ...flock.board, on: true, id: newId(), owner, announced: true } }, [{ type: 'joined', first }]);
    }
    case 'leaveBoard':
      return answer(flock.board.on ? { ...flock, board: { ...flock.board, on: false, id: null, owner: null } } : flock);
  }
};

// --- The leaderboard ---

// "Ann Marie Baker Jr." as "Ann B.". Null if it can't be shortened without giving away more than the
// first name, such as one written without spaces.
const NOT_A_LAST_NAME = /^(jr|sr|ii|iii|iv)\.?$/i;
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
export const boardOwner = (fullName: string): string | null => {
  const [first, ...rest] = fullName.split(/\s+/).filter(word => /^\p{L}/u.test(word));
  if (!first) return null;
  const last = rest.filter(word => !NOT_A_LAST_NAME.test(word)).pop();
  if (!last && NO_SPACES.test(first)) return null;
  const short = [...first].slice(0, 30).join('');
  return last ? `${short} ${[...last][0]!.toUpperCase()}.` : short;
};

// Oldest member of the flock first. There is only one for now.
const hensInOrder = (flock: Flock) => Object.entries(flock.hens).sort(([, a], [, b]) => a.joinedAt - b.joinedAt);

// The hen her owner sees.
export const mainHen = (flock: Flock): [string, FlockHen] | null => hensInOrder(flock)[0] ?? null;

export const boardRow = (flock: Flock, month: string): BoardRow | null => {
  const hens = hensInOrder(flock).map(([, { name, breed }]) => ({ name, breed }));
  const tally = flock.months[month];
  if (!flock.board.on || flock.board.hidden || !hens.length || !tally?.eggs) return null;
  return { owner: flock.board.owner, hens, ...tally };
};

// What has to change on the board to match. A flock has one row a month, under an ID that is new each
// time it joins, so leaving or being hidden has to clear every month it was in.
export const boardChanges = (before: Flock | null, after: Flock, month: string) => {
  const was = before?.board.id ?? null;
  const gone = was !== null && (was !== after.board.id || !after.board.on || after.board.hidden);
  const row = boardRow(after, month);
  const old = before && was === after.board.id ? boardRow(before, month) : null;
  const same = row && old && row.eggs === old.eggs && row.gold === old.gold;
  return {
    remove: gone ? Object.keys(after.months).map(m => ({ month: m, id: was })) : [],
    write: row && !same ? { month, id: after.board.id!, row } : null,
  };
};
