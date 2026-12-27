/**
 * End-to-end test of updateMembership against the Auth, Firestore and Functions
 * emulators. Skipped when they aren't running.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { httpsCallable } from 'firebase/functions';
import { doc, getDoc } from 'firebase/firestore';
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

  it('refuses anyone who is not an admin', async () => {
    await createTestUser('member@example.com', 'Member');
    await signInWithEmailAndPassword(auth, 'member@example.com', 'password123');
    await expect(httpsCallable(functions, 'updateMembership')(payment)).rejects.toThrow(/admin access required/i);
  }, 30000);
});
