/**
 * End-to-end test of adminSendEmail posting an announcement to chat, against the
 * Auth, Firestore and Functions emulators. Skipped when they aren't running.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { httpsCallable } from 'firebase/functions';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { functions, db, auth } from '../../firebase';
import { clearFirestoreEmulator, clearAuthEmulator, createTestUser, seedTestBreeder } from '../test-helpers';

const PROJECT_ID = import.meta.env.VITE_FIREBASE_PROJECT_ID;

let emulatorAvailable = false;
try {
  const res = await fetch(`http://127.0.0.1:5001/${PROJECT_ID}/us-east1/adminSendEmail`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: {} }),
    signal: AbortSignal.timeout(10000),
  });
  emulatorAvailable = res.status !== 404;
} catch {
  /* emulator not running */
}

const announcement = {
  template: 'announcement',
  subject: 'Tags are here',
  customBodyHtml: '<p>Hello <strong>farmers</strong></p>',
  customBodyText: 'Hello **farmers**',
  alsoChat: true,
};

describe.skipIf(!emulatorAvailable)('adminSendEmail — announcement to email and chat', () => {
  beforeEach(async () => {
    await signOut(auth);
    await clearFirestoreEmulator();
    await clearAuthEmulator();
  });

  it('reaches an owner of two farms once, by both channels, without queueing a second email', async () => {
    const owner = await createTestUser('owner@example.com', 'Jane Doe');
    await seedTestBreeder('farm-one', { account: { ownerUid: owner.uid } });
    await seedTestBreeder('farm-two', { account: { ownerUid: owner.uid } });
    await seedTestBreeder('unclaimed', { profile: { contactEmail: 'unclaimed@example.com' } });

    const admin = await createTestUser('admin@example.com', 'Zoe Admin', true);
    await signInWithEmailAndPassword(auth, 'admin@example.com', 'password123');

    const result = await httpsCallable(functions, 'adminSendEmail')({
      ...announcement,
      recipients: ['farm-one', 'farm-two', 'unclaimed'].map(slug => ({ type: 'farm', slug })),
    });
    expect(result.data).toEqual({ sent: 2, skipped: 0, chatted: 1 });

    const threadId = `support_${owner.uid}`;
    const thread = (await getDoc(doc(db, 'inquiry_threads', threadId))).data()!;
    expect(thread).toMatchObject({ type: 'support', status: 'closed', startedByAdmin: true });
    expect(thread.unreadCount[owner.uid]).toBe(1);
    expect(thread.lastNotifiedAt[owner.uid].toMillis()).toBe(thread.updatedAt.toMillis());

    const messages = await getDocs(collection(db, 'inquiry_threads', threadId, 'messages'));
    expect(messages.docs.map(d => d.data())).toEqual([
      expect.objectContaining({ senderUid: admin.uid, senderName: 'Zoe Admin', text: 'Hello **farmers**', read: false }),
    ]);
  }, 30000);

  it('refuses anyone who is not an admin', async () => {
    const user = await createTestUser('member@example.com', 'Some Member');
    await signInWithEmailAndPassword(auth, 'member@example.com', 'password123');

    await expect(httpsCallable(functions, 'adminSendEmail')({
      ...announcement,
      recipients: [{ type: 'user', uid: user.uid }],
    })).rejects.toThrow(/admin access required/i);
  }, 30000);
});
