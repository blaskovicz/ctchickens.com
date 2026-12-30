import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const { onSnapshot, stop } = vi.hoisted(() => ({ onSnapshot: vi.fn(), stop: vi.fn() }));
vi.mock('firebase/firestore', () => ({ onSnapshot }));

import { SLOW_READ_MS, isRefused, listen, readOnce } from '../firestoreReads';

const target = {} as import('firebase/firestore').Query;
const onData = vi.fn();
const onTrouble = vi.fn();
let send: (snapshot: object) => void;
let refuse: (err: Error) => void;
const cached = { docs: [], metadata: { fromCache: true } };
const answer = { docs: ['hen'], metadata: { fromCache: false }, docChanges: () => ['added'] };

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  onSnapshot.mockImplementation((_target, _options, next, error) => {
    send = next;
    refuse = error;
    return stop;
  });
});
afterEach(() => { vi.useRealTimers(); });

describe('readOnce', () => {
  it('waits through a dropped connection for the real answer', async () => {
    const read = readOnce(target);
    send(cached);
    send(answer);
    await expect(read).resolves.toBe(answer);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('gives up, and stops listening, when there is still no answer', async () => {
    const read = expect(readOnce(target)).rejects.toThrow('too slow');
    send(cached);
    await vi.advanceTimersByTimeAsync(SLOW_READ_MS);
    await read;
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('passes on a refusal right away', async () => {
    const refusal = Object.assign(new Error('no'), { code: 'permission-denied' });
    const read = expect(readOnce(target)).rejects.toBe(refusal);
    refuse(refusal);
    await read;
    expect(isRefused(refusal)).toBe(true);
    expect(isRefused(new Error('too slow'))).toBe(false);
  });
});

describe('listen', () => {
  it('reports a slow start, then still delivers once the connection is back', () => {
    listen(target, onData, onTrouble);
    vi.advanceTimersByTime(SLOW_READ_MS);
    expect(onTrouble).toHaveBeenCalledTimes(1);
    send(answer);
    expect(onData).toHaveBeenCalledExactlyOnceWith(answer);
  });

  it('delivers later changes, but not updates without any', () => {
    listen(target, onData, onTrouble);
    send(answer);
    send({ ...answer, docChanges: () => [] });
    expect(onData).toHaveBeenCalledTimes(1);
    const changedOffline = { ...answer, metadata: { fromCache: true } };
    send(changedOffline);
    expect(onData).toHaveBeenLastCalledWith(changedOffline);
    vi.advanceTimersByTime(SLOW_READ_MS);
    expect(onTrouble).not.toHaveBeenCalled();
  });

  it('says nothing after it is stopped', () => {
    listen(target, onData, onTrouble)();
    vi.advanceTimersByTime(SLOW_READ_MS);
    expect(onTrouble).not.toHaveBeenCalled();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

it('is the only place that reads Firestore directly', () => {
  const src = join(process.cwd(), 'src');
  const direct = (readdirSync(src, { recursive: true }) as string[])
    .filter(file => /\.(ts|vue)$/.test(file) && !file.includes('__tests__') && file !== 'firestoreReads.ts')
    .filter(file => /\b(getDocs?|onSnapshot)\(/.test(readFileSync(join(src, file), 'utf8')));
  expect(direct).toEqual([]);
});
