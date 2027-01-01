// Saved hens. The rules are in shared-flock.ts. This reads and writes around them, in one transaction,
// so two taps, two tabs or two devices can't both win.
import { randomUUID } from 'crypto';
import { getAuth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { formatDisplayName } from './emailHelpers';
import {
  BadRequest, boardChanges, connecticutDay, monthOf, playFlock, readAction, readFlock,
  type Flock, type FlockAction, type Played,
} from './shared-flock';

export interface FlockAnswer extends Played {
  now: number; // the server's clock, so the browser can draw with it
}

const rowRef = (db: Firestore, month: string, id: string) =>
  db.collection('hen_boards').doc(month).collection('hens').doc(id);

// The name on their Facebook login, as "Ann B.". The displayName on the account or in `users` won't do,
// because people can change those from a browser.
export async function boardName(uid: string): Promise<string | null> {
  const { providerData } = await getAuth().getUser(uid);
  const name = providerData.find(({ providerId }) => providerId === 'facebook.com')?.displayName?.trim();
  return name ? formatDisplayName(name).slice(0, 40) : null;
}

// The clock, chance, IDs and logins can be replaced in tests.
export interface Outside {
  now: () => number;
  random: () => number;
  newId: () => string;
  boardName: (uid: string) => Promise<string | null>;
}
const REAL: Outside = { now: Date.now, random: Math.random, newId: randomUUID, boardName };

export async function tendFlockFor(db: Firestore, uid: string, sent: unknown, outside: Outside = REAL): Promise<FlockAnswer> {
  let action: FlockAction;
  try {
    action = readAction(sent);
  } catch (err) {
    if (err instanceof BadRequest) throw new HttpsError('invalid-argument', err.message);
    throw err;
  }
  const ref = db.collection('flocks').doc(uid);
  // If this fails, so does joining. They can try again, which is better than joining without a name.
  const owner = action.action === 'joinBoard' ? await outside.boardName(uid) : null;
  return db.runTransaction(async (tx) => {
    const before = readFlock((await tx.get(ref)).data());
    // One reading for everything, so the day, the month and the care times always agree.
    const now = outside.now();
    const day = connecticutDay(now);
    const played = playFlock(before, action, { now, day, random: outside.random, newId: outside.newId, owner });
    // Saved even when the action was refused, or refusals could be used to throw results away.
    if (played.flock && played.flock !== before) {
      tx.set(ref, played.flock);
      const { remove, write } = boardChanges(before, played.flock, monthOf(day));
      remove.forEach(({ month, id }) => tx.delete(rowRef(db, month, id)));
      if (write) tx.set(rowRef(db, write.month, write.id), write.row);
    }
    return { ...played, now };
  });
}

// Takes a hen off the board for good. An admin only sees board rows, so that's what they send.
export async function hideHenOnBoard(db: Firestore, sent: unknown): Promise<{ hidden: boolean }> {
  const { month, id } = (sent ?? {}) as { month?: unknown; id?: unknown };
  if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month) || typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) {
    throw new HttpsError('invalid-argument', 'Expected a board row.');
  }
  return db.runTransaction(async (tx) => {
    const found = (await tx.get(db.collection('flocks').where('board.id', '==', id).limit(1))).docs[0];
    const before: Flock | null = found ? readFlock(found.data()) : null;
    // No flock has it, such as after an account was deleted. Clear the row anyway.
    if (!found || !before) {
      tx.delete(rowRef(db, month, id));
      return { hidden: false };
    }
    const after: Flock = { ...before, rev: before.rev + 1, board: { ...before.board, hidden: true } };
    tx.set(found.ref, after);
    boardChanges(before, after, month).remove.forEach(row => tx.delete(rowRef(db, row.month, row.id)));
    tx.delete(rowRef(db, month, id));
    return { hidden: true };
  });
}
