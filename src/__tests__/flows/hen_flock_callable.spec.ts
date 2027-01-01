/**
 * The hen functions and rules the way the website meets them: real logins, callables and Firestore
 * rules, on the emulators. Skipped when they aren't running, except in CI.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { httpsCallable } from 'firebase/functions';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc } from 'firebase/firestore';
import { FacebookAuthProvider, linkWithCredential, signInWithEmailAndPassword, signOut, unlink, updateProfile } from 'firebase/auth';
import { functions, db, auth } from '../../firebase';
import { connecticutDay, monthOf, type Flock } from '../../shared-flock';
import { clearAuthEmulator, clearFirestoreEmulator, createTestUser } from '../test-helpers';

const PROJECT_ID = import.meta.env.VITE_FIREBASE_PROJECT_ID;

let emulatorAvailable = false;
try {
  const res = await fetch(`http://127.0.0.1:5001/${PROJECT_ID}/us-east1/tendFlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: {} }),
    signal: AbortSignal.timeout(10000),
  });
  emulatorAvailable = res.status !== 404;
} catch {
  /* emulator not running */
}

const hen = { id: 'b1', name: 'Dolly', breed: 'silkie', adoptedAt: Date.now(), eggs: ['cream'], eggDays: [null], collected: 1 };
const denied = { code: 'permission-denied' };

// In CI they must run, so a broken emulator fails instead of passing quietly.
describe.skipIf(!emulatorAvailable && !process.env.CI)('tendFlock and hideHen', () => {
  const tend = async (data: unknown) => (await httpsCallable<unknown, { flock: Flock; refused: string | null }>(functions, 'tendFlock')(data)).data;
  const login = async (email: string, admin = false) => {
    const user = await createTestUser(email, 'Someone', admin);
    await signInWithEmailAndPassword(auth, email, 'password123');
    return user.uid;
  };
  // The emulator takes made-up Facebook logins written like this.
  const linkFacebook = (name: string) =>
    linkWithCredential(auth.currentUser!, FacebookAuthProvider.credential(JSON.stringify({ sub: `fb-${Date.now()}`, name })));
  const again = (email: string) => signInWithEmailAndPassword(auth, email, 'password123');
  const month = monthOf(connecticutDay(Date.now()));
  const board = () => getDocs(query(collection(db, `hen_boards/${month}/hens`), orderBy('eggs', 'desc'), orderBy('gold', 'desc'), limit(10)));

  beforeEach(async () => {
    await signOut(auth);
    await clearFirestoreEmulator();
    await clearAuthEmulator();
  });

  it('takes a hen from saved to the leaderboard to hidden', async () => {
    await expect(tend({ action: 'save', hen })).rejects.toMatchObject({ code: 'functions/unauthenticated' });

    const uid = await login('ann@example.com');
    await linkFacebook('Ann Marie Baker');
    // Both of these are open to anyone with a login, so the board must not use them.
    await updateProfile(auth.currentUser!, { displayName: 'Fake Name' });
    await updateDoc(doc(db, 'users', uid), { displayName: 'Fake Name' });
    const { flock } = await tend({ action: 'save', hen });
    const id = Object.keys(flock.hens)[0]!;
    for (const need of ['food', 'water', 'love']) await tend({ action: 'care', hen: id, need });
    expect((await tend({ action: 'care', hen: id, need: 'food' })).refused).toBe('too_soon');
    await tend({ action: 'joinBoard', showName: true });
    expect((await getDoc(doc(db, 'flocks', uid))).data()).toMatchObject({ months: { [month]: { eggs: 1 } }, board: { on: true } });

    await signOut(auth);
    const [row] = (await board()).docs;
    expect(Object.keys(row!.data()).sort()).toEqual(['eggs', 'gold', 'hens', 'owner']);
    expect(row!.data()).toMatchObject({ owner: 'Ann B.', hens: [{ name: 'Dolly', breed: 'silkie' }] });
    expect(JSON.stringify([row!.id, row!.data()])).not.toContain(uid);

    await login('bob@example.com');
    const hide = httpsCallable(functions, 'hideHen');
    await expect(hide({ month, id: row!.id })).rejects.toMatchObject({ code: 'functions/permission-denied' });
    await login('boss@example.com', true);
    expect((await hide({ month, id: row!.id })).data).toEqual({ hidden: true });
    expect((await board()).empty).toBe(true);

    await again('ann@example.com');
    await tend({ action: 'leaveBoard' });
    await tend({ action: 'joinBoard', showName: true });
    expect((await board()).empty).toBe(true);
  }, 60000);

  it('gives nobody a name without a Facebook login, or without asking', async () => {
    const uid = await login('ann@example.com');
    await linkFacebook('Ann Baker');
    await unlink(auth.currentUser!, 'facebook.com');
    const { flock } = await tend({ action: 'save', hen: { ...hen, name: 'Zach A.' } });
    for (const need of ['food', 'water', 'love']) await tend({ action: 'care', hen: Object.keys(flock.hens)[0]!, need });
    // What the first version of the page sends. It said their name wouldn't show.
    await expect(tend({ action: 'joinBoard' })).rejects.toMatchObject({ code: 'functions/invalid-argument' });
    expect((await board()).empty).toBe(true);
    await tend({ action: 'joinBoard', showName: true });
    expect((await board()).docs[0]!.data()).toMatchObject({ owner: null, hens: [{ name: 'Zach A.' }] });
    expect((await getDoc(doc(db, 'flocks', uid))).data()).toMatchObject({ board: { owner: null } });
  }, 60000);

  it('keeps every browser from writing, and other people from looking', async () => {
    const uid = await login('ann@example.com');
    await tend({ action: 'save', hen });
    const mine = doc(db, 'flocks', uid);
    const row = doc(db, `hen_boards/${month}/hens/r1`);
    const writes = () => [
      () => updateDoc(mine, { eggs: [{ color: 'gold', day: null, hen: 'x' }] }), () => deleteDoc(mine),
      () => setDoc(doc(db, 'flocks', `${uid}2`), { v: 1 }), () => setDoc(doc(db, `flocks/${uid}/messages/x`), { text: 'hi' }),
      () => setDoc(row, { name: 'Cheat', eggs: 99 }), () => deleteDoc(row), () => setDoc(doc(db, `hen_boards/${month}`), { done: true }),
    ];
    for (const write of writes()) await expect(write()).rejects.toMatchObject(denied);
    await expect(getDocs(collection(db, 'flocks'))).rejects.toMatchObject(denied);

    await login('bob@example.com');
    await expect(getDoc(mine)).rejects.toMatchObject(denied);
    // Their own, before they have one.
    expect((await getDoc(doc(db, 'flocks', auth.currentUser!.uid))).exists()).toBe(false);

    await login('boss@example.com', true);
    expect((await getDoc(mine)).exists()).toBe(true);
    expect((await getDocs(collection(db, 'flocks'))).size).toBe(1);
    for (const write of writes()) await expect(write()).rejects.toMatchObject(denied);

    await signOut(auth);
    await expect(getDoc(mine)).rejects.toMatchObject(denied);
  }, 60000);
});
