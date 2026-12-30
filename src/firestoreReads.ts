import { onSnapshot } from 'firebase/firestore';
import type { DocumentReference, DocumentSnapshot, Query, QuerySnapshot, Unsubscribe } from 'firebase/firestore';

/** How long to wait for the server before telling the visitor something is wrong. */
export const SLOW_READ_MS = 10_000;

/** True when the rules (or App Check) said no, as opposed to a connection problem. */
export const isRefused = (err: unknown) => (err as { code?: string } | null)?.code === 'permission-denied';

/**
 * Use these instead of Firestore's getDoc, getDocs and onSnapshot. When the connection drops,
 * those can report "nothing there" as if they had checked. These wait for the server's answer.
 *
 * If that takes too long it calls `onTrouble` but keeps listening, so `onData` can still follow.
 */
export function listen(target: Query, onData: (snapshot: QuerySnapshot) => void, onTrouble: (err: Error) => void): Unsubscribe;
export function listen(target: DocumentReference, onData: (snapshot: DocumentSnapshot) => void, onTrouble: (err: Error) => void): Unsubscribe;
export function listen(target: any, onData: (snapshot: any) => void, onTrouble: (err: Error) => void): Unsubscribe {
  let answered = false;
  const slowTimer = setTimeout(() => onTrouble(new Error('The connection was lost or is too slow.')), SLOW_READ_MS);
  const stop = onSnapshot(target, { includeMetadataChanges: true }, (snapshot: any) => {
    if (!answered && snapshot.metadata.fromCache) return;
    // Later updates that only say "back online" or "saved" carry no new data.
    if (answered && snapshot.docChanges?.().length === 0) return;
    answered = true;
    clearTimeout(slowTimer);
    onData(snapshot);
  }, (err: Error) => {
    clearTimeout(slowTimer);
    onTrouble(err);
  });
  return () => {
    clearTimeout(slowTimer);
    stop();
  };
}

/** Reads a document or query once. Rides out a short drop, and throws if there's still no answer. */
export function readOnce(target: Query): Promise<QuerySnapshot>;
export function readOnce(target: DocumentReference): Promise<DocumentSnapshot>;
export function readOnce(target: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const stop = listen(target, (snapshot) => {
      stop();
      resolve(snapshot);
    }, (err) => {
      stop();
      reject(err);
    });
  });
}
