import { ref, shallowRef } from 'vue';
import { onAuthStateChanged } from 'firebase/auth';
import { doc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { auth, db, functions } from '../firebase';
import { readOnce } from '../firestoreReads';
import { readFlock, type Flock, type FlockAction, type Played } from '../shared-flock';
import { ACCOUNT_KEY } from './useLazyHen';

// A member's saved hen: reading her, and telling the server what they did. The server decides what
// happens, so nothing here changes the flock by itself.

// 'waiting' and 'lost' are not the same as having no hen. Showing the browser's hen in either case
// would have a member looking after the wrong one.
export type AccountStatus = 'waiting' | 'signed-out' | 'ready' | 'lost';
type Answer = Played & { now: number };

const TRY_AGAIN_AFTER = 3_000;
const TOO_SLOW = 10_000;
const STUCK = 15_000;
const KNOWN_VERSION = 1;

const status = ref<AccountStatus>('waiting');
const flock = shallowRef<Flock | null>(null);
// Whether this browser has shown a saved hen before, and so should say something if it can't.
const remembered = ref(false);
let ahead = 0; // how far the server's clock is ahead of this one
const knowsTime = ref(false); // only an answer tells. Until then this device's clock could be wrong
let uid: string | null = null;
let visit = 0; // changes with the login, so an answer meant for someone else is dropped
let line: Promise<unknown> = Promise.resolve();
let started = false;

const remember = (yes: boolean) => {
  remembered.value = yes;
  try {
    if (yes) localStorage.setItem(ACCOUNT_KEY, '1');
    else localStorage.removeItem(ACCOUNT_KEY);
  } catch { /* she just won't be expected next time */ }
};

const take = (next: Flock | null) => {
  // An answer can arrive after a newer one.
  if (next && flock.value && next.rev < flock.value.rev) return;
  flock.value = next;
  if (next) remember(true);
};

// From a newer version of the site, in a way this one can't follow.
const check = (saved: Flock | null) => {
  if (saved && saved.v > KNOWN_VERSION) throw new Error('This page is out of date.');
};

const read = async () => {
  const mine = visit;
  const before = flock.value;
  const saved = readFlock((await readOnce(doc(db, 'flocks', uid!))).data());
  if (mine !== visit) return;
  check(saved);
  // Finding nothing is old news if she was saved while this was looking.
  if (saved || flock.value === before) take(saved);
  status.value = 'ready';
};

const load = async () => {
  const mine = visit;
  try {
    await read();
  } catch {
    await new Promise(resolve => setTimeout(resolve, TRY_AGAIN_AFTER));
    if (mine !== visit) return;
    // If the security check said no, asking again on this page won't help, but reloading can.
    await read().catch(() => { if (mine === visit) status.value = 'lost'; });
  }
};

const arrive = (who: string | null) => {
  visit++;
  uid = who;
  flock.value = null;
  ahead = 0;
  knowsTime.value = false;
  line = Promise.resolve();
  if (who === null) {
    remember(false);
    status.value = 'signed-out';
    return;
  }
  status.value = 'waiting';
  load();
};

const start = () => {
  if (started) return;
  started = true;
  try { remembered.value = localStorage.getItem(ACCOUNT_KEY) !== null; } catch { /* nothing to remember */ }
  // The first call comes once the login has settled, however long that takes.
  onAuthStateChanged(auth, user => arrive(user?.uid ?? null));
};

const reload = () => (status.value === 'ready' ? read().catch(() => {}) : Promise.resolve());

// TOO_SLOW starts only once Firebase has checked the login and the page. If that never finishes, neither
// would anything waiting in line behind it.
const unlessStuck = <T>(work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  const stuck = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Stuck.')), STUCK); });
  return Promise.race([work, stuck]).finally(() => clearTimeout(timer));
};

// One at a time, in order. Answers with null if it isn't known what happened, after looking again.
const send = (action: FlockAction): Promise<Answer | null> => {
  const mine = visit;
  const sent = line.then(async () => {
    if (mine !== visit) return null;
    // Giving up on a call doesn't stop it. A join that lands late mustn't undo leaving.
    const asked = action.action === 'joinBoard' && flock.value ? { ...action, rev: flock.value.rev } : action;
    try {
      const { data } = await unlessStuck(httpsCallable<FlockAction, Answer>(functions, 'tendFlock', { timeout: TOO_SLOW })(asked));
      if (mine !== visit) return null;
      const next = readFlock(data.flock);
      check(next);
      ahead = data.now - Date.now();
      knowsTime.value = true;
      take(next);
      return data;
    } catch {
      // Too slow isn't the same as not done. Not a logout either: a failed security check looks like one.
      if (mine === visit) await reload();
      return null;
    }
  });
  line = sent;
  return sent;
};

const serverNow = () => Date.now() + ahead;

export const useHenAccount = () => ({ status, flock, remembered, knowsTime, start, reload, send, serverNow });
