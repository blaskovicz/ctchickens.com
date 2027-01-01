import { ref, shallowRef } from 'vue';
import { connecticutDay, playFlock, readAction, type Flock, type FlockAction } from '../shared-flock';
import type { AccountStatus } from '../composables/useHenAccount';

// Stands in for useHenAccount, with a server that runs the real rules. Use it with vi.mock, and change
// `server` to log in, slow it down or break it.
export const makeFakeAccount = () => {
  const status = ref<AccountStatus>('signed-out');
  const flock = shallowRef<Flock | null>(null);
  const remembered = ref(false);
  const knowsTime = ref(false);
  let ids = 0;
  const server = {
    saved: null as Flock | null,
    sent: [] as FlockAction[],
    takes: 0,      // ms
    fails: false,  // never hears about it
    loses: false,  // does it, but the answer is lost
    ahead: 0,      // ms its clock is ahead
    random: () => 0.9,
    // vi.resetModules doesn't remake mocked modules, so call this before each test.
    reset() {
      Object.assign(server, { saved: null, sent: [], takes: 0, fails: false, loses: false, ahead: 0 });
      knowsTime.value = false;
      server.logOut();
    },
    logIn(saved: Flock | null = null) { server.saved = saved; flock.value = saved; remembered.value = saved !== null; status.value = 'ready'; },
    logOut() { flock.value = null; remembered.value = false; status.value = 'signed-out'; },
  };
  const theirTime = () => Date.now() + server.ahead;
  const serverNow = () => Date.now() + (knowsTime.value ? server.ahead : 0);
  let line: Promise<unknown> = Promise.resolve();
  const send = (action: FlockAction) => {
    const sent = line.then(async () => {
      server.sent.push(action);
      if (server.takes) await new Promise(resolve => setTimeout(resolve, server.takes));
      if (server.fails) return null;
      const now = theirTime();
      const played = playFlock(server.saved, readAction(JSON.parse(JSON.stringify(action))), {
        now, day: connecticutDay(now), random: server.random, newId: () => `server-${++ids}`, owner: 'Ann B.',
      });
      server.saved = played.flock;
      flock.value = played.flock;
      if (!server.loses) knowsTime.value = true;
      return server.loses ? null : { ...played, now };
    });
    line = sent;
    return sent;
  };
  const account = {
    status, flock, remembered, knowsTime, send, serverNow,
    start: () => {},
    reload: async () => { if (status.value === 'ready') flock.value = server.saved; },
  };
  return { server, account, useHenAccount: () => account };
};
