/**
 * End-to-end test of updateMembership against the Auth, Firestore and Functions
 * emulators. Skipped when they aren't running.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { httpsCallable } from 'firebase/functions';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import { signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { functions, db, auth } from '../../firebase';
import { todayInConnecticut, addYear } from '../../shared-membership';
import { clearFirestoreEmulator, clearAuthEmulator, createTestUser, seedTestBreeder } from '../test-helpers';

const PROJECT_ID = import.meta.env.VITE_FIREBASE_PROJECT_ID;

let emulatorAvailable = false;
try {
  const res = await fetch(`http://127.0.0.1:5001/${PROJECT_ID}/us-east1/updateMembership`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: {} }),
    signal: AbortSignal.timeout(10000),
  });
  emulatorAvailable = res.status !== 404;
} catch {
  /* emulator not running */
}

const today = todayInConnecticut();
const payment = { slug: 'pond-place', entryId: 'p1', action: 'payment', date: today, plan: 'standard', amountCents: 4900, method: 'paypal' };

describe.skipIf(!emulatorAvailable)('updateMembership', () => {
  beforeEach(async () => {
    await signOut(auth);
    await clearFirestoreEmulator();
    await clearAuthEmulator();
    await seedTestBreeder('pond-place', { account: { isVerified: false } });
  });

  it('records a payment once and turns the badge on', async () => {
    await createTestUser('admin@example.com', 'Admin', true);
    await signInWithEmailAndPassword(auth, 'admin@example.com', 'password123');
    const update = httpsCallable(functions, 'updateMembership');
    expect((await update(payment)).data).toEqual({ applied: true });
    expect((await update(payment)).data).toEqual({ applied: false });

    const membership = (await getDoc(doc(db, 'memberships', 'pond-place'))).data()!;
    expect(membership).toMatchObject({ plan: 'standard', paidThrough: addYear(today) });
    expect(membership.log).toHaveLength(1);
    const { account } = (await getDoc(doc(db, 'directory_members', 'pond-place'))).data()!;
    expect(account).toMatchObject({ isVerified: true, memberSince: Number(today.slice(0, 4)), status: 'published' });
  }, 30000);

  it('thanks the owner by email and support chat, once, even when sent twice together', async () => {
    const owner = await createTestUser('owner@example.com', 'Owner');
    await seedTestBreeder('pond-place', { account: { ownerUid: owner.uid, isVerified: false } });
    await createTestUser('admin@example.com', 'Admin', true);
    await signInWithEmailAndPassword(auth, 'admin@example.com', 'password123');
    const update = httpsCallable(functions, 'updateMembership');
    // In the emulator, emails are written to a file instead of being sent.
    const results = await Promise.all([1, 2].map(() => update({ ...payment, thankYou: true })));
    expect(results.map(r => r.data)).toEqual(expect.arrayContaining([
      { applied: true, thankYou: ['email', 'chat'] }, { applied: false },
    ]));

    const messages = await getDocs(collection(db, 'inquiry_threads', `support_${owner.uid}`, 'messages'));
    expect(messages.docs.map(d => d.data().text)).toEqual([expect.stringContaining('We have received and recorded your $49 payment')]);
    const membership = (await getDoc(doc(db, 'memberships', 'pond-place'))).data()!;
    expect(membership.log).toHaveLength(1);
    expect(membership.log[0].thankYou).toEqual(['email', 'chat']);
  }, 30000);

  it('refuses anyone who is not an admin', async () => {
    await createTestUser('member@example.com', 'Member');
    await signInWithEmailAndPassword(auth, 'member@example.com', 'password123');
    await expect(httpsCallable(functions, 'updateMembership')(payment)).rejects.toThrow(/admin access required/i);
  }, 30000);

  it('shows a membership to its owner without the private notes, and to nobody else', async () => {
    const owner = await createTestUser('owner@example.com', 'Owner');
    await seedTestBreeder('pond-place', { account: { ownerUid: owner.uid, isVerified: false } });
    await createTestUser('admin@example.com', 'Admin', true);
    await signInWithEmailAndPassword(auth, 'admin@example.com', 'password123');
    await httpsCallable(functions, 'updateMembership')({ ...payment, note: 'private note' });

    const getMemberships = httpsCallable(functions, 'getMemberships');
    await signInWithEmailAndPassword(auth, 'owner@example.com', 'password123');
    expect((await getMemberships({ slugs: ['pond-place'] })).data).toEqual({
      'pond-place': {
        plan: 'standard', comp: false, paidThrough: addYear(today), payTo: null,
        payments: [{ date: today, amountCents: 4900, method: 'paypal' }],
      },
    });

    await createTestUser('member@example.com', 'Member');
    await signInWithEmailAndPassword(auth, 'member@example.com', 'password123');
    await expect(getMemberships({ slugs: ['pond-place'] })).rejects.toThrow(/don't own this farm/i);
  }, 30000);
});
