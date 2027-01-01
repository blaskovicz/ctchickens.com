// @vitest-environment node
/**
 * Saved hens against the real Firestore emulator: everything that depends on transactions. Uses its own
 * project, so other tests don't interfere. Skipped when the emulator isn't running, except in CI.
 */
import { describe, it, expect, beforeEach } from 'vitest';
// The functions package's own copy, so its types match this Firestore.
import { initializeApp } from '../../../functions/node_modules/firebase-admin/lib/app';
import { getFirestore } from '../../../functions/node_modules/firebase-admin/lib/firestore';
import { hideHenOnBoard, tendFlockFor, type Outside } from '../../../functions/src/henFlock';
import type { Flock } from '../../shared-flock';

let emulatorAvailable = false;
try {
  await fetch('http://127.0.0.1:8080/', { signal: AbortSignal.timeout(5000) });
  emulatorAvailable = true;
} catch {
  /* emulator not running */
}

const NOON = Date.UTC(2027, 0, 10, 17);
const DAY = 24 * 60 * 60 * 1000;

// In CI they must run, so a broken emulator fails instead of passing quietly.
describe.skipIf(!emulatorAvailable && !process.env.CI)('saved hens', () => {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
  const db = getFirestore(initializeApp({ projectId: 'demo-hen-flock' }, 'hen-flock'));
  let uid = '';
  let next = 0;
  beforeEach(() => { uid = `member-${Date.now()}-${++next}`; });

  const outside = (now: number): Outside => ({ now: () => now, random: () => 0.9, newId: () => `${uid}-${++next}`, boardName: async () => 'Ann B.' });
  const send = (action: unknown, now = NOON) => tendFlockFor(db, uid, action, outside(now));
  const hen = (over = {}) => ({
    id: 'b1', name: 'Dolly', breed: 'leghorn', adoptedAt: NOON - DAY, eggs: ['white'], eggDays: ['2027-01-09'], collected: 1, ...over,
  });
  const flock = async () => (await db.collection('flocks').doc(uid).get()).data() as Flock | undefined;
  const henId = async () => Object.keys((await flock())!.hens)[0]!;
  const care = async (need: string, now = NOON) => send({ action: 'care', hen: await henId(), need }, now);
  const ready = async (now = NOON) => { await care('food', now); await care('water', now); };
  const rows = async (month = '2027-01') => {
    const found = await db.collection('hen_boards').doc(month).collection('hens').get();
    return found.docs.filter(d => d.id.startsWith(uid)).map(d => d.data());
  };
  const moveIn = () => send({ action: 'save', hen: hen() });

  it('saves one hen, however many times it is asked at once', async () => {
    const answers = await Promise.all([1, 2, 3, 4, 5].map(n => send({ action: 'save', hen: hen({ id: `b${n}` }) })));
    const saved = await flock();
    expect(Object.keys(saved!.hens)).toHaveLength(1);
    expect(answers.filter(a => a.events.length)).toHaveLength(1);
    for (const a of answers) expect(a).toMatchObject({ now: NOON, flock: { hens: saved!.hens } });
  }, 20000);

  it('lays one egg and writes one row when petted and joined many times at once', async () => {
    await moveIn();
    await ready();
    const id = await henId();
    await Promise.all([
      ...Array.from({ length: 10 }, () => send({ action: 'care', hen: id, need: 'love' })),
      ...Array.from({ length: 5 }, () => send({ action: 'joinBoard', showName: true })),
    ]);
    expect(await flock()).toMatchObject({ lastEggDay: '2027-01-10', months: { '2027-01': { eggs: 1, gold: 0 } } });
    expect((await flock())!.eggs).toHaveLength(2);
    expect(await rows()).toEqual([{ owner: 'Ann B.', hens: [{ name: 'Dolly', breed: 'leghorn' }], eggs: 1, gold: 0 }]);
  }, 30000);

  it('leaves no row behind when she leaves, or is hidden, while laying', async () => {
    for (const how of ['leave', 'hide'] as const) {
      // A new member each time, because a hidden hen stays hidden and would prove nothing the second time.
      for (let run = 0; run < 5; run++) {
        uid = `member-${Date.now()}-${++next}`;
        await moveIn();
        await send({ action: 'joinBoard', showName: true });
        // With a row already up, and another egg on the way.
        await ready(NOON - DAY);
        await care('love', NOON - DAY);
        expect(await rows()).toHaveLength(1);
        await ready();
        const id = await henId();
        const boardId = (await flock())!.board.id;
        await Promise.all([
          send({ action: 'care', hen: id, need: 'love' }),
          how === 'leave' ? send({ action: 'leaveBoard' }) : hideHenOnBoard(db, { month: '2027-01', id: boardId }),
        ]);
        expect(await rows(), `${how}, run ${run}`).toEqual([]);
        expect((await flock())!.months['2027-01']).toEqual({ eggs: 2, gold: 0 });
      }
    }
  }, 40000);

  it('clears every month she was on the board, and starts each new one empty', async () => {
    await moveIn();
    await send({ action: 'joinBoard', showName: true });
    const february = Date.UTC(2027, 1, 3, 17);
    for (const now of [NOON, february]) { await ready(now); await care('love', now); }
    expect([await rows('2027-01'), await rows('2027-02'), await rows('2027-03')].map(r => r.length)).toEqual([1, 1, 0]);
    await send({ action: 'leaveBoard' }, february);
    expect([...await rows('2027-01'), ...await rows('2027-02')]).toEqual([]);
  }, 20000);

  it('joins nobody if their name can\'t be looked up', async () => {
    await moveIn();
    const before = await flock();
    const broken = { ...outside(NOON), boardName: async () => { throw new Error('no answer'); } };
    await expect(tendFlockFor(db, uid, { action: 'joinBoard', showName: true }, broken)).rejects.toThrow('no answer');
    expect(await flock()).toEqual(before);
  });

  it('says no without changing anything, and says what is true now', async () => {
    await moveIn();
    await care('food');
    const before = await flock();
    const early = await care('food', NOON + 60_000);
    expect(early).toMatchObject({ refused: 'too_soon', readyIn: 6 * 3_600_000 - 60_000, flock: before, events: [] });
    expect(await flock()).toEqual(before);
  });

  it('clears a row nobody has any more, and turns down nonsense', async () => {
    await db.collection('hen_boards').doc('2027-01').collection('hens').doc(`${uid}-gone`).set({ owner: null, hens: [{ name: 'Ghost', breed: 'leghorn' }], eggs: 9, gold: 0 });
    expect(await hideHenOnBoard(db, { month: '2027-01', id: `${uid}-gone` })).toEqual({ hidden: false });
    expect(await rows()).toEqual([]);
    for (const bad of [null, {}, { month: '2027-01' }, { month: '../flocks', id: 'x' }, { month: '2027-01', id: 'a/b' }]) {
      await expect(hideHenOnBoard(db, bad)).rejects.toMatchObject({ code: 'invalid-argument' });
    }
    await expect(send({ action: 'giveEggs' })).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(await flock()).toBeUndefined();
  });
});
