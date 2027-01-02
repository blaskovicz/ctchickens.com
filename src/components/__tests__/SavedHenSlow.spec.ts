import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { createStore } from 'vuex';
import { connecticutDay, playFlock, readAction, type Flock } from '../../shared-flock';

// Everything real except Firebase itself, which is slow, loses answers and refuses reads. SavedHen.spec.ts
// replaces useHenAccount, so what goes wrong between it and the card can only be seen here.
const cloud = vi.hoisted(() => ({
  arrive: (_: { uid: string } | null) => {},
  flocks: {} as Record<string, unknown>,
  uid: null as string | null,
  calls: [] as string[],
  callTakes: 0,
  readTakes: 0,
  loses: false,        // does it, but the answer never arrives
  readsRefused: 0,
  ahead: 0,            // ms the server's clock is ahead
  refuseWith: '',      // a reason from a newer server
  play: (_: unknown): unknown => undefined,
}));
const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
vi.mock('../../firebase', () => ({ auth: {}, db: {}, functions: {}, trackEvent: vi.fn() }));
vi.mock('../../composables/useCluck', () => ({ cluck: vi.fn(), clearThroat: vi.fn() }));
vi.mock('firebase/auth', () => ({
  onAuthStateChanged: (_: unknown, arrive: typeof cloud.arrive) => { cloud.arrive = (user) => { cloud.uid = user?.uid ?? null; arrive(user); }; },
}));
vi.mock('firebase/firestore', () => ({ doc: (_: unknown, __: string, uid: string) => uid, collection: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), query: () => 'board' }));
vi.mock('../../firestoreReads', () => ({
  readOnce: async (what: string) => {
    if (what === 'board') return { docs: [] };
    const found = cloud.flocks[what]; // what was there when it was asked
    await later(cloud.readTakes);
    if (cloud.readsRefused > 0) { cloud.readsRefused--; throw Object.assign(new Error(), { code: 'permission-denied' }); }
    return { data: () => found };
  },
}));
vi.mock('firebase/functions', () => ({
  httpsCallable: () => async (sent: { action: string; need?: string }) => {
    cloud.calls.push(sent.need ?? sent.action);
    const loses = cloud.loses;
    await later(cloud.callTakes);
    const answer = cloud.play(sent);
    if (loses) throw Object.assign(new Error(), { code: 'functions/deadline-exceeded' });
    return { data: answer };
  },
}));

const HOUR = 3_600_000;
const NOON = Date.UTC(2027, 0, 10, 17);
let wrapper: VueWrapper;
let ids = 0;
const store = createStore({ getters: { isAdmin: () => false }, actions: { loginWithFacebook: () => {} } });

const keep = (over = {}) => localStorage.setItem('pet-hen', JSON.stringify({
  v: 1, shooed: false,
  hen: { id: 'b1', adoptedAt: NOON - 24 * HOUR, name: 'Dolly', breed: 'silkie', caredAt: { food: 0, water: 0, love: 0 }, eggs: ['cream'], eggDays: [null], collected: 1, lastEggDay: null, ...over },
}));
const stored = () => JSON.parse(localStorage.getItem('pet-hen')!).hen;
const mine = (uid = 'ann') => cloud.flocks[uid] as Flock;
const theHen = (uid = 'ann') => Object.values(mine(uid).hens)[0]!;
// A hen saved earlier, last looked after `hoursAgo` by the server's clock.
const saved = (hoursAgo: number, uid = 'ann') => {
  const at = { now: NOON, day: connecticutDay(NOON), random: () => 0.9, newId: () => `h${++ids}`, owner: null };
  const flock = playFlock(null, { action: 'save', hen: { id: 'elsewhere', name: 'Reba', breed: 'leghorn', adoptedAt: NOON, eggs: [], eggDays: [], collected: 0 } }, at).flock!;
  const cared = NOON + cloud.ahead - hoursAgo * HOUR;
  Object.values(flock.hens)[0]!.caredAt = { food: cared, water: cared, love: cared };
  cloud.flocks[uid] = flock;
};

async function visit(uid: string | null) {
  vi.resetModules();
  document.body.innerHTML = '<span id="hen-nav"></span><div id="hen-footer"></div>';
  const { default: PetHen } = await import('../PetHen.vue');
  const history = createMemoryHistory();
  history.replace('/');
  const router = createRouter({ history, routes: [{ path: '/', name: 'home', component: { template: '<div/>' } }] });
  wrapper = mount(PetHen, { global: { plugins: [router, store] }, attachTo: document.body });
  await router.isReady();
  cloud.arrive(uid ? { uid } : null);
  await wait(cloud.readTakes + 10);
}
const wait = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); await flushPromises(); };
const button = (label: string) => wrapper.findAll('button').find(b => b.text() === label || b.attributes('aria-label') === label);
const press = async (label: string) => { await button(label)!.trigger('click'); await flushPromises(); };
// Answers the dialog, which is outside the card.
const confirm = async (label: string) => {
  await wait(500);
  [...document.querySelectorAll<HTMLButtonElement>('.modal .modal-footer button')].find(b => b.textContent!.trim() === label)!.click();
  await wait(500);
  await flushPromises();
};
const openCard = async () => { document.querySelector<HTMLButtonElement>('#hen-nav button')!.click(); await flushPromises(); };
const news = () => wrapper.find('.hen-news').text();

describe('a saved hen on a bad connection', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOON });
    localStorage.clear();
    sessionStorage.clear();
    document.elementsFromPoint = () => [];
    Object.assign(cloud, { flocks: {}, calls: [], callTakes: 0, readTakes: 0, loses: false, readsRefused: 0, ahead: 0, refuseWith: '' });
    cloud.play = (sent) => {
      const now = Date.now() + cloud.ahead;
      const uid = cloud.uid!;
      if (cloud.refuseWith) return { flock: cloud.flocks[uid], events: [], refused: cloud.refuseWith, readyIn: 0, now };
      const played = playFlock((cloud.flocks[uid] as Flock) ?? null, readAction(JSON.parse(JSON.stringify(sent))), {
        now, day: connecticutDay(now), random: () => 0.9, newId: () => `h${++ids}`, owner: null,
      });
      cloud.flocks[uid] = played.flock ?? undefined;
      return { ...played, now };
    };
  });
  afterEach(() => {
    wrapper.unmount();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('knows she was saved even if the answer is lost, and does not offer her to the next person', async () => {
    keep();
    await visit('ann');
    await openCard();
    cloud.loses = true;
    await press('Save Dolly to your account');
    await wait(100);
    expect(news()).toContain('Dolly is saved');
    expect(stored().saved).toBe(true);
    expect(wrapper.text()).not.toContain('still in this browser');
    cloud.arrive({ uid: 'bob' });
    await wait(100);
    expect(document.querySelector('#hen-nav button')).toBe(null);
  });

  it('is not wiped out by a slower look from before she was saved', async () => {
    keep();
    await visit('ann');
    cloud.readTakes = 3_000;
    await openCard(); // starts looking, and will find nothing
    cloud.callTakes = 500;
    await press('Save Dolly to your account');
    await wait(600);
    expect(news()).toContain('Dolly is saved');
    await wait(4_000);
    expect(wrapper.find('h2').text()).toBe('Dolly');
  });

  it('cannot lay an egg that gets lost while she is being saved', async () => {
    await visit('ann');
    document.querySelector<HTMLButtonElement>('#hen-footer button')!.click();
    await flushPromises();
    cloud.callTakes = 4_000;
    await wrapper.find('#hen-name').setValue('Loretta');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    for (const need of ['Feed', 'Water', 'Pet']) await press(need);
    expect(wrapper.find('.hen-laid').exists()).toBe(false);
    expect(stored().eggs).toEqual([]);
    await wait(5_000);
    cloud.callTakes = 0;
    for (const need of ['Feed', 'Water', 'Pet']) { await press(need); await wait(50); }
    expect(wrapper.find('.hen-laid').exists()).toBe(true);
    expect(mine().eggs).toHaveLength(1);
  });

  it('believes what happened, not the lost answer', async () => {
    saved(20);
    await visit('ann');
    await openCard();
    cloud.loses = true;
    await press('Feed');
    await wait(50);
    expect(button('Feed, ready in 6h')).toBeTruthy();
    expect(news()).not.toContain('notice');
    await press('Water');
    await wait(50);
    await press('Pet');
    await wait(50);
    expect(news()).toBe('She laid a white egg! Tap it to collect it.');
  });

  it('asks the server when the device may have the wrong time', async () => {
    cloud.ahead = 4 * HOUR;
    saved(7);
    await visit('ann');
    await openCard();
    await press(button('Feed') ? 'Feed' : button('Feed, ready in 3h') ? 'Feed, ready in 3h' : 'missing');
    await wait(50);
    expect(cloud.calls).toEqual(['food']);
    expect(theHen().caredAt.food).toBe(NOON + 4 * HOUR + 10);
    // She's still content from 7 hours ago, and hasn't laid today.
    expect(news()).toContain('She laid a white egg!');
    expect(button('Feed, ready in 6h')).toBeTruthy();
  });

  it('does not pretend to feed her when she was fed a moment ago on another device', async () => {
    saved(1);
    await visit('ann');
    await openCard();
    await press('Feed, ready in 5h');
    expect(wrapper.find('.bowl').exists()).toBe(false);
    await wait(50);
    expect(news()).toContain("She's stuffed");
  });

  it('has something to say about a reason it has never heard of', async () => {
    saved(20);
    await visit('ann');
    await openCard();
    cloud.refuseWith = 'mites';
    for (const need of ['Feed', 'Pet']) {
      await press(need);
      await wait(50);
      expect(news()).toBe("Reba isn't up for that right now.");
    }
  });

  it('says she is out of sight to someone who has never saved a hen, too', async () => {
    keep();
    cloud.readsRefused = 2;
    await visit('ann');
    await wait(4_000);
    expect(document.querySelector('#hen-nav button')?.getAttribute('aria-label')).toContain('out of sight');
  });

  it('leaves nothing running if her card is closed while she is being saved', async () => {
    keep();
    await visit('ann');
    await openCard();
    cloud.callTakes = 1_000;
    await press('Save Dolly to your account');
    await wrapper.find('.hen-close').trigger('click');
    await wait(2_000);
    const ticks = vi.spyOn(globalThis, 'setTimeout');
    await wait(30_000);
    const acting = ticks.mock.calls.filter(([, ms]) => ms === 1_800 || (ms! >= 1_500 && ms! <= 4_000));
    ticks.mockRestore();
    expect(acting).toEqual([]);
  });

  it('does not say joining or leaving the board failed when only the answer was lost', async () => {
    saved(1);
    Object.assign(mine(), { eggs: [{ color: 'white', day: null, hen: 'x' }], collected: 1 });
    await visit('ann');
    await openCard();
    await wrapper.find('.hen-standing').trigger('click');
    cloud.loses = true;
    for (const [pressed, next, yes] of [['Put Reba on the board', 'Take Reba off the board', 'Put her on'], ['Take Reba off the board', 'Put Reba on the board', 'Take her off']] as const) {
      await press(pressed);
      await confirm(yes);
      await wait(50);
      expect(button(next)).toBeTruthy();
      expect(wrapper.text()).not.toContain("didn't go through");
    }
    cloud.play = () => { throw new Error('down'); };
    await press('Put Reba on the board');
    await confirm('Put her on');
    expect(wrapper.text()).toContain("didn't go through");
  });

  it('does not put her back on the board when a join lands after they left', async () => {
    saved(1);
    Object.assign(mine(), { eggs: [{ color: 'white', day: null, hen: 'x' }], collected: 1 });
    await visit('ann');
    await openCard();
    await wrapper.find('.hen-standing').trigger('click');
    cloud.callTakes = 60_000;
    await press('Put Reba on the board');
    await confirm('Put her on');
    await wait(16_000);
    expect(wrapper.text()).toContain("didn't go through");
    cloud.callTakes = 0;
    await press('Put Reba on the board');
    await confirm('Put her on');
    expect(mine().board.on).toBe(true);
    await press('Take Reba off the board');
    await confirm('Take her off');
    await wait(60_000);
    expect(cloud.calls).toEqual(['joinBoard', 'joinBoard', 'leaveBoard']);
    expect(mine().board.on).toBe(false);
  });

  it('does not let one person\'s stuck call hold up the next', async () => {
    saved(20, 'ann');
    saved(20, 'bob');
    await visit('ann');
    await openCard();
    const food = () => wrapper.find('[role="meter"][aria-label="Food"]').attributes('aria-valuenow');
    const hungry = food();
    cloud.callTakes = 60_000;
    await press('Feed');
    expect(food()).toBe('100');
    cloud.arrive({ uid: 'bob' });
    await wait(50);
    if (!wrapper.find('.hen-card').exists()) await openCard();
    expect(food()).toBe(hungry);
    cloud.callTakes = 5_000;
    await press('Feed');
    expect([food(), cloud.calls.length]).toEqual(['100', 2]);
    await wait(5_100);
    expect(theHen('bob').caredAt.food).toBeGreaterThan(NOON);
  });

  it('notices when another tab has saved her', async () => {
    keep();
    await visit('ann');
    cloud.play({ action: 'save', hen: { id: 'b1', name: 'Dolly', breed: 'silkie', adoptedAt: NOON, eggs: [], eggDays: [], collected: 0 } });
    keep({ saved: true });
    window.dispatchEvent(new StorageEvent('storage', { key: 'pet-hen' }));
    await wait(50);
    expect(document.querySelector('#hen-nav button')?.getAttribute('aria-label')).toBe('Visit Dolly');
  });

  it('keeps the keyboard in her card when the button they pressed goes away', async () => {
    keep();
    await visit('ann');
    await openCard();
    button('Save Dolly to your account')!.element.focus();
    await press('Save Dolly to your account');
    await wait(50);
    expect(document.activeElement?.classList.contains('hen-card')).toBe(true);
  });
});
