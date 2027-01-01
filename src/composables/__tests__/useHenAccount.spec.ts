import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Flock } from '../../shared-flock';

// The real thing, with Firebase replaced underneath it.
const fire = vi.hoisted(() => ({
  arrive: (_: { uid: string } | null) => {},
  docs: {} as Record<string, unknown>,
  read: [] as string[],
  readFails: 0,
  call: (_: unknown): Promise<unknown> => Promise.resolve(),
}));
vi.mock('../../firebase', () => ({ auth: {}, db: {}, functions: {} }));
vi.mock('firebase/auth', () => ({ onAuthStateChanged: (_: unknown, arrive: typeof fire.arrive) => { fire.arrive = arrive; } }));
vi.mock('firebase/firestore', () => ({ doc: (_: unknown, ...path: string[]) => path.join('/') }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => async (sent: unknown) => ({ data: await fire.call(sent) }) }));
vi.mock('../../firestoreReads', () => ({
  readOnce: async (path: string) => {
    fire.read.push(path);
    if (fire.readFails > 0) { fire.readFails--; throw new Error('refused'); }
    return { data: () => fire.docs[path] };
  },
}));

const flock = (rev: number, over: Partial<Flock> = {}): Flock => ({
  v: 1, rev, hens: {}, eggs: [], brought: 0, collected: 0, lastEggDay: null, months: {},
  board: { on: false, id: null, owner: null, hidden: false, announced: false }, ...over,
});
const answer = (next: Flock, now = Date.now()) => ({ flock: next, events: [], refused: null, readyIn: 0, now });

describe('useHenAccount', () => {
  const start = async () => {
    vi.resetModules();
    const account = (await import('../useHenAccount')).useHenAccount();
    account.start();
    return account;
  };
  const settle = () => vi.advanceTimersByTimeAsync(0);
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    Object.assign(fire, { docs: {}, read: [], readFails: 0 });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('waits for the login to settle, then tells no hen from not logged in', async () => {
    const account = await start();
    expect(account.status.value).toBe('waiting');
    fire.arrive(null);
    expect(account.status.value).toBe('signed-out');
    fire.arrive({ uid: 'ann' });
    expect(account.status.value).toBe('waiting');
    await settle();
    expect([account.status.value, account.flock.value, fire.read]).toEqual(['ready', null, ['flocks/ann']]);
  });

  it('tries once more, then says she is lost instead of saying there is no hen', async () => {
    fire.docs['flocks/ann'] = flock(3);
    fire.readFails = 1;
    const account = await start();
    fire.arrive({ uid: 'ann' });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(account.status.value).toBe('ready');
    expect(localStorage.getItem('pet-hen-account')).toBe('1');

    fire.readFails = 2;
    const later = await start();
    fire.arrive({ uid: 'ann' });
    await vi.advanceTimersByTimeAsync(3_000);
    expect([later.status.value, later.remembered.value]).toEqual(['lost', true]);
    fire.arrive(null);
    expect([later.remembered.value, localStorage.getItem('pet-hen-account')]).toEqual([false, null]);
  });

  it('drops answers meant for whoever was logged in before', async () => {
    fire.docs = { 'flocks/ann': flock(9), 'flocks/bob': flock(1) };
    const account = await start();
    fire.arrive({ uid: 'ann' });
    await settle();
    let reply = (_: unknown) => {};
    fire.call = () => new Promise((resolve) => { reply = resolve; });
    const sent = account.send({ action: 'joinBoard', showName: true });
    await settle();
    fire.arrive({ uid: 'bob' });
    await settle();
    reply(answer(flock(10)));
    expect(await sent).toBe(null);
    // Bob's has a lower number than Ann's, which mustn't matter.
    expect(account.flock.value!.rev).toBe(1);
  });

  it('ignores an older flock, sends one thing at a time, and learns the server\'s clock', async () => {
    fire.docs['flocks/ann'] = flock(5);
    const account = await start();
    fire.arrive({ uid: 'ann' });
    await settle();
    const order: string[] = [];
    fire.call = async (sent) => {
      order.push(`start ${(sent as { action: string }).action}`);
      await new Promise(resolve => setTimeout(resolve, 100));
      order.push('end');
      return answer(flock(order.length === 2 ? 7 : 6), Date.now() + 90_000);
    };
    const both = Promise.all([account.send({ action: 'joinBoard', showName: true }), account.send({ action: 'leaveBoard' })]);
    await vi.advanceTimersByTimeAsync(300);
    await both;
    expect(order).toEqual(['start joinBoard', 'end', 'start leaveBoard', 'end']);
    expect(account.flock.value!.rev).toBe(7);
    expect(account.serverNow() - Date.now()).toBe(90_000);
  });

  it('looks again when a call fails, and is not logged out by it', async () => {
    fire.docs['flocks/ann'] = flock(5);
    const account = await start();
    fire.arrive({ uid: 'ann' });
    await settle();
    fire.docs['flocks/ann'] = flock(6);
    fire.call = async () => { throw Object.assign(new Error('no token'), { code: 'functions/unauthenticated' }); };
    expect(await account.send({ action: 'joinBoard', showName: true })).toBe(null);
    expect([account.status.value, account.flock.value!.rev]).toEqual(['ready', 6]);
  });

  it('gives up on a call that never finishes, so the next one gets its turn', async () => {
    fire.docs['flocks/ann'] = flock(5);
    const account = await start();
    fire.arrive({ uid: 'ann' });
    await settle();
    let calls = 0;
    fire.call = () => (++calls === 1 ? new Promise(() => {}) : Promise.resolve(answer(flock(6))));
    const both = Promise.all([account.send({ action: 'collect', collected: 1 }), account.send({ action: 'leaveBoard' })]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect((await both).map(a => a?.flock?.rev)).toEqual([undefined, 6]);
  });

  it('does not guess at a flock from a newer version', async () => {
    fire.docs['flocks/ann'] = flock(5, { v: 2 });
    const account = await start();
    fire.arrive({ uid: 'ann' });
    await vi.advanceTimersByTimeAsync(3_000);
    expect([account.status.value, account.flock.value]).toEqual(['lost', null]);
  });
});
