// @vitest-environment node
/**
 * syncThreadReadStatus against the real Firestore emulator. Uses its own project, so other
 * tests don't interfere. Skipped when the emulator isn't running.
 */
import { describe, it, expect } from 'vitest';
// The functions package's own copy, so its types match this Firestore.
import { initializeApp } from '../../../functions/node_modules/firebase-admin/lib/app';
import { getFirestore } from '../../../functions/node_modules/firebase-admin/lib/firestore';
import { syncThreadReadStatus } from '../../../functions/src/threadReadStatus';

let emulatorAvailable = false;
try {
  await fetch('http://127.0.0.1:8080/', { signal: AbortSignal.timeout(5000) });
  emulatorAvailable = true;
} catch {
  /* emulator not running */
}

describe.skipIf(!emulatorAvailable)('syncThreadReadStatus', () => {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  const db = getFirestore(initializeApp({ projectId: 'demo-thread-read-status' }, 'thread-read-status'));

  const seed = async (id: string, messages: { senderUid: string; read: boolean; at: number }[]) => {
    const thread = db.collection('inquiry_threads').doc(id);
    await thread.set({ userUid: 'member', lastMessage: 'Hi' });
    await Promise.all(messages.map(({ at, ...m }, i) =>
      thread.collection('messages').doc(`m${i}`).set({ ...m, createdAt: new Date(at) })));
    return thread;
  };

  it('copies the latest message, not the latest one written', async () => {
    const thread = await seed(`latest-${Date.now()}`, [
      { senderUid: 'admin', read: false, at: 2000 },
      { senderUid: 'member', read: true, at: 1000 },
    ]);

    expect(await syncThreadReadStatus(db, thread.id)).toBe(true);
    const { lastMessageAt, ...rest } = (await thread.get()).data()!;
    expect(rest).toEqual({ userUid: 'member', lastMessage: 'Hi', lastSenderUid: 'admin', lastMessageRead: false });
    expect(lastMessageAt.toMillis()).toBe(2000);
  });

  it('updates when the message is read, then leaves the thread alone', async () => {
    const thread = await seed(`read-${Date.now()}`, [{ senderUid: 'admin', read: false, at: 1000 }]);
    await syncThreadReadStatus(db, thread.id);
    await thread.collection('messages').doc('m0').update({ read: true });

    expect(await syncThreadReadStatus(db, thread.id)).toBe(true);
    expect((await thread.get()).data()?.lastMessageRead).toBe(true);
    expect(await syncThreadReadStatus(db, thread.id)).toBe(false);
  });

  it('updates the date when the same person sends another message', async () => {
    const thread = await seed(`again-${Date.now()}`, [{ senderUid: 'admin', read: false, at: 1000 }]);
    await syncThreadReadStatus(db, thread.id);
    await thread.collection('messages').doc('m1').set({ senderUid: 'admin', read: false, createdAt: new Date(2000) });

    expect(await syncThreadReadStatus(db, thread.id)).toBe(true);
    expect((await thread.get()).data()?.lastMessageAt.toMillis()).toBe(2000);
  });

  it('ends up right when many messages are marked read at once', async () => {
    const thread = await seed(`many-${Date.now()}`, [{ senderUid: 'admin', read: true, at: 1000 }]);
    const results = await Promise.all(Array.from({ length: 10 }, () => syncThreadReadStatus(db, thread.id)));

    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await thread.get()).data()?.lastMessageRead).toBe(true);
  });

  it('ignores a thread that is missing or has no messages', async () => {
    const empty = await seed(`empty-${Date.now()}`, []);
    expect(await syncThreadReadStatus(db, empty.id)).toBe(false);
    expect(await syncThreadReadStatus(db, 'missing')).toBe(false);
  });
});
