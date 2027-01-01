import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { createStore } from 'vuex';
import { playFlock, connecticutDay, type Flock } from '../../shared-flock';

// A hen saved to an account, with a stand-in server that runs the real rules.
vi.mock('../../firebase', () => ({ trackEvent: vi.fn(), db: {}, functions: {} }));
vi.mock('../../composables/useCluck', () => ({ cluck: vi.fn(), clearThroat: vi.fn() }));
vi.mock('../../composables/useHenAccount', async () => (await import('../../__tests__/fake-hen-account')).makeFakeAccount());
const boardRows = vi.hoisted(() => ({ rows: [] as { id: string; eggs: number; gold: number; [field: string]: unknown }[], fails: false }));
const hideHen = vi.hoisted(() => vi.fn());
vi.mock('../../firestoreReads', () => ({
  readOnce: async () => {
    if (boardRows.fails) throw new Error('no');
    return { docs: boardRows.rows.map(({ id, ...row }) => ({ id, data: () => row })) };
  },
}));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), limit: vi.fn(), orderBy: vi.fn(), query: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: (_: unknown, name: string) => async (data: unknown) => hideHen(name, data) }));

const HOUR = 3_600_000;
const NOON = Date.UTC(2027, 0, 10, 17);
const page = { template: '<div/>' };
const loginWithFacebook = vi.fn();
let admin = false;
let wrapper: VueWrapper;
let server: ReturnType<typeof import('../../__tests__/fake-hen-account')['makeFakeAccount']>['server'];

const browserHen = (over = {}) => ({
  id: 'b1', adoptedAt: NOON - 24 * HOUR, name: 'Dolly', breed: 'silkie', caredAt: { food: 0, water: 0, love: 0 },
  eggs: ['cream'], eggDays: ['2027-01-09'], collected: 1, lastEggDay: '2027-01-09', ...over,
});
const keep = (over = {}) => localStorage.setItem('pet-hen', JSON.stringify({ v: 1, hen: browserHen(over), shooed: false }));
const stored = () => JSON.parse(localStorage.getItem('pet-hen')!).hen;
const savedFlock = (name = 'Reba', over: Partial<Flock> = {}): Flock => {
  const at = { now: NOON, day: connecticutDay(NOON), random: () => 0.9, newId: () => 'h1', owner: 'Zoe Q.' };
  const flock = playFlock(null, { action: 'save', hen: { id: 'other', name, breed: 'ameraucana', adoptedAt: NOON, eggs: [], eggDays: [], collected: 0 } }, at).flock!;
  return { ...flock, ...over };
};

async function visit() {
  vi.resetModules();
  ({ server } = (await import('../../composables/useHenAccount')) as unknown as { server: typeof server });
  server.reset();
  document.body.innerHTML = '<span id="hen-nav"></span><div id="hen-footer"></div>';
  const { default: PetHen } = await import('../PetHen.vue');
  const history = createMemoryHistory();
  history.replace('/');
  const router = createRouter({ history, routes: [{ path: '/', name: 'home', component: page }] });
  const store = createStore({ getters: { isAdmin: () => admin }, actions: { loginWithFacebook: () => loginWithFacebook() } });
  wrapper = mount(PetHen, { global: { plugins: [router, store] }, attachTo: document.body });
  await router.isReady();
  await flushPromises();
}
const nav = () => document.querySelector<HTMLButtonElement>('#hen-nav button');
const openCard = async () => { nav()!.click(); await flushPromises(); };
const button = (label: string) => wrapper.findAll('button').find(b => b.text() === label || b.attributes('aria-label') === label);
const press = async (label: string) => { await button(label)!.trigger('click'); await flushPromises(); };
const news = () => wrapper.find('.hen-news').text();
const wait = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };
// Answers the dialog, which is outside the card.
const confirm = async (label: string) => {
  await wait(500);
  [...document.querySelectorAll<HTMLButtonElement>('.modal .modal-footer button')].find(b => b.textContent!.trim() === label)!.click();
  await wait(500);
  await flushPromises();
};
const dialog = () => document.querySelector('.modal')?.textContent ?? '';
const flip = () => press("This month's leaderboard");

describe('a saved hen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOON });
    localStorage.clear();
    sessionStorage.clear();
    document.elementsFromPoint = () => [];
    Object.assign(boardRows, { rows: [], fails: false });
    hideHen.mockReset();
    loginWithFacebook.mockReset();
    admin = false;
  });
  afterEach(() => {
    wrapper.unmount();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('is never saved without being asked, then moves over with her eggs in one tap', async () => {
    keep();
    await visit();
    server.logIn();
    await flushPromises();
    await openCard();
    expect(server.sent).toEqual([]);
    await press('Save Dolly to your account');
    expect(news()).toContain('Dolly is saved');
    expect(server.saved).toMatchObject({ brought: 1, eggs: [{ color: 'cream', day: '2027-01-09' }] });
    expect(stored()).toMatchObject({ id: 'b1', saved: true });
    expect(button('Saved to your account') ?? wrapper.find('[aria-label="Saved to your account"]').exists()).toBeTruthy();
    expect(button('Save Dolly to your account')).toBeUndefined();
  });

  it('stays safe in the browser when saving fails', async () => {
    keep();
    await visit();
    server.logIn();
    server.fails = true;
    await flushPromises();
    await openCard();
    await press('Save Dolly to your account');
    expect(news()).toContain('still safe in this browser');
    expect(stored().saved).toBeUndefined();
    server.fails = false;
    await press('Save Dolly to your account');
    expect(stored().saved).toBe(true);
  });

  it('is saved on its own when someone logged in keeps a new hen', async () => {
    await visit();
    server.logIn();
    await flushPromises();
    (document.querySelector('#hen-footer button') as HTMLButtonElement).click();
    await flushPromises();
    await wrapper.find('#hen-name').setValue('Loretta');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(Object.values(server.saved!.hens)[0]).toMatchObject({ name: 'Loretta' });
    expect(wrapper.find('h2').text()).toBe('Loretta');
  });

  it('eats right away, and lays when the server says so', async () => {
    await visit();
    server.logIn(savedFlock());
    await flushPromises();
    await openCard();
    server.takes = 800;
    for (const need of ['Feed', 'Water']) { await press(need); await wait(1_000); }
    await press('Pet');
    expect(wrapper.find('.hen-portrait .hen').classes()).toContain('hen-ruffle');
    expect(news()).not.toContain('egg');
    await wait(900);
    expect(news()).toBe('She laid a blue egg! Tap it to collect it.');
    await wrapper.find('.hen-laid').trigger('click');
    expect(wrapper.findAll('.hen-cup .hen-egg')).toHaveLength(1);
    await wait(900);
    expect(server.saved).toMatchObject({ collected: 1, months: { '2027-01': { eggs: 1, gold: 0 } } });
    expect(localStorage.getItem('pet-hen')).toBe(null);
  });

  it('fills her bars right away, and takes it back if the server never heard', async () => {
    await visit();
    server.logIn(savedFlock());
    await flushPromises();
    await openCard();
    const food = () => wrapper.find('[role="meter"][aria-label="Food"]').attributes('aria-valuenow');
    expect(food()).toBe('35');
    Object.assign(server, { takes: 2_000, fails: true });
    await press('Feed');
    expect([food(), news()]).toEqual(['100', 'Gone in four seconds.']);
    await press('Feed, ready in 6h');
    expect(news()).toContain("She's stuffed");
    await wait(2_100);
    expect([food(), server.saved!.rev]).toEqual(['35', 1]);
    expect(news()).toContain("didn't seem to notice");

    Object.assign(server, { fails: false });
    await press('Feed');
    await wait(1_000);
    expect(food()).toBe('100');
    await wait(1_100);
    expect(food()).toBe('100');
    expect(server.sent).toHaveLength(2);
  });

  it('says something at once when it has to ask the server first', async () => {
    await visit();
    const fed = savedFlock();
    Object.values(fed.hens)[0]!.caredAt.food = NOON - HOUR;
    server.logIn(fed);
    await flushPromises();
    await openCard();
    server.takes = 2_000;
    const food = () => wrapper.find('[role="meter"][aria-label="Food"]').attributes('aria-valuenow');
    const before = food();
    expect(Number(before)).toBeLessThan(100);
    await press('Feed, ready in 5h');
    expect(news()).toBe('Reba is thinking about it.');
    expect(food()).toBe(before);
    await wait(2_100);
    expect(news()).toContain("She's stuffed");
  });

  it('is turned down by the server when another device fed her first', async () => {
    await visit();
    server.logIn(savedFlock());
    await flushPromises();
    await openCard();
    const id = Object.keys(server.saved!.hens)[0]!;
    const fed = playFlock(server.saved, { action: 'care', hen: id, need: 'food' }, { now: NOON, day: '2027-01-10', random: () => 0.9, newId: () => 'x', owner: null });
    server.saved = fed.flock;
    await press('Feed');
    expect(news()).toContain("She's stuffed");
    expect(button('Feed, ready in 6h')).toBeTruthy();
  });

  it('only bothers the server when petting matters, and never asks twice at once', async () => {
    await visit();
    server.logIn(savedFlock());
    await flushPromises();
    await openCard();
    server.takes = 500;
    for (let i = 0; i < 6; i++) await press('Pet');
    await press('Feed');
    await press('Feed, ready in 6h');
    await wait(3_000);
    for (let i = 0; i < 6; i++) await press('Pet');
    await wait(3_000);
    expect(server.sent.map(s => ('need' in s ? s.need : s.action))).toEqual(['love', 'food']);
  });

  it('looks again when an answer is lost, and says so when nothing happened', async () => {
    await visit();
    server.logIn(savedFlock());
    await flushPromises();
    await openCard();
    server.fails = true;
    await press('Feed');
    expect(news()).toContain("didn't seem to notice");
    expect(button('Feed')).toBeTruthy();
    Object.assign(server, { fails: false, loses: true });
    await press('Feed');
    expect(button('Feed, ready in 6h')).toBeTruthy();
  });

  it('goes by the server\'s clock, not the device\'s', async () => {
    await visit();
    server.ahead = 30 * HOUR;
    server.logIn(savedFlock());
    await flushPromises();
    await openCard();
    await press('Feed');
    expect(button('Feed, ready in 6h')).toBeTruthy();
    expect(Object.values(server.saved!.hens)[0]!.caredAt.food).toBe(NOON + 30 * HOUR);
  });

  it('never shows the browser\'s hen while the account\'s is loading or lost', async () => {
    keep();
    await visit();
    for (const status of ['waiting', 'lost'] as const) {
      const { account } = (await import('../../composables/useHenAccount')) as unknown as { account: { status: { value: string }; remembered: { value: boolean } } };
      account.status.value = status;
      account.remembered.value = true;
      await flushPromises();
      await wait(60_000);
      expect(nav()?.getAttribute('aria-label') ?? null).toBe(status === 'lost' ? 'Your hen is out of sight. Reload to look again' : null);
      expect(wrapper.find('.hen-walker').exists()).toBe(false);
    }
  });

  it('is not offered to the next person on a shared computer', async () => {
    keep({ saved: true });
    await visit();
    expect(nav()).toBe(null);
    server.logIn();
    await flushPromises();
    expect(nav()).toBe(null);
    expect(document.querySelector('#hen-footer')!.textContent).toBe('Meet the hen');
  });

  it('says where she went after logging out, and offers a fresh start', async () => {
    keep({ saved: true });
    await visit();
    (document.querySelector('#hen-footer button') as HTMLButtonElement).click();
    await flushPromises();
    expect(wrapper.text()).toContain('Dolly is on your account');
    await press('Log in to see her');
    expect(loginWithFacebook).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem('pet-hen-login')).toBe('1');
    await wrapper.find('#hen-name').setValue('Patsy');
    await wrapper.find('form').trigger('submit');
    expect(stored()).toMatchObject({ name: 'Patsy', eggs: [] });
    expect(stored().saved).toBeUndefined();
  });

  it('mentions once that a different hen is still in this browser', async () => {
    keep();
    await visit();
    server.logIn(savedFlock('Reba'));
    await flushPromises();
    await openCard();
    expect(wrapper.find('h2').text()).toBe('Reba');
    expect(wrapper.text()).toContain("Dolly is still in this browser");
    await press('Got it');
    await wrapper.find('.hen-close').trigger('click');
    await openCard();
    expect(wrapper.text()).not.toContain('still in this browser');
    expect(stored().name).toBe('Dolly');
  });

  it('suggests logging in after the first egg, until told no', async () => {
    keep();
    await visit();
    await openCard();
    expect(wrapper.text()).toContain('so Dolly is here next time');
    await press('No thanks');
    expect(wrapper.text()).not.toContain('so Dolly is here next time');
    expect(JSON.parse(localStorage.getItem('pet-hen-said')!)).toEqual(['login']);
  });

  it('opens her card again after logging in from it', async () => {
    keep();
    sessionStorage.setItem('pet-hen-login', '1');
    await visit();
    server.logIn();
    await flushPromises();
    expect(button('Save Dolly to your account')).toBeTruthy();
    expect(sessionStorage.getItem('pet-hen-login')).toBe(null);
  });

  it('says when each egg was laid, and whether it counts', async () => {
    const about = async (egg: number) => {
      await wrapper.findAll('.hen-held')[egg]!.trigger('click');
      return wrapper.find('.hen-held-egg').text();
    };
    keep({ eggs: ['gold', 'cream'], eggDays: [null, '2027-01-09'], collected: 2 });
    await visit();
    await openCard();
    expect(wrapper.find('.hen-held-egg').exists()).toBe(false);
    expect(wrapper.findAll('.hen-held')[1]!.attributes('aria-label')).toBe('Cream egg, laid Saturday, January 9, 2027');
    expect(await about(1)).toBe("Cream egg, laid Saturday, January 9, 2027. It's only in this browser, so it doesn't count on the leaderboard.");
    expect(await about(0)).toContain('Gold egg, laid before we kept track of days.');

    // Thirteen eggs: the first carton is full, so the one on show starts with the last egg.
    const eggs = Array.from({ length: 13 }, (_, i) => ({ color: 'blue', day: `2027-01-${String(i + 1).padStart(2, '0')}`, hen: 'h1' }));
    server.logIn(savedFlock('Reba', { eggs, brought: 12, collected: 13 }));
    await flushPromises();
    await openCard();
    expect(wrapper.findAll('.hen-held')).toHaveLength(1);
    expect(await about(0)).toBe("Blue egg, laid Wednesday, January 13, 2027. It will count if you put her on the January leaderboard.");
    server.logIn(savedFlock('Reba', { eggs: eggs.slice(0, 2), brought: 1, collected: 2 }));
    await flushPromises();
    expect(await about(0)).toContain("before you saved her, so it doesn't count");
    expect(await about(1)).toContain('It will count if you put her on');
    const board = { on: true, id: 'mine', owner: 'Zoe Q.', hidden: false, announced: true };
    server.logIn(savedFlock('Reba', { eggs: eggs.slice(0, 2), brought: 1, collected: 2, board }));
    await flushPromises();
    expect(await about(1)).toContain('It counts on the January leaderboard.');
    server.logIn(savedFlock('Reba', { eggs: eggs.slice(0, 2), brought: 1, collected: 2, board: { ...board, hidden: true } }));
    await flushPromises();
    expect(await about(1)).toContain("It's in January's egg count.");
    server.logIn(savedFlock('Reba', { eggs: eggs.slice(0, 2), brought: 1, collected: 2, board }));
    vi.setSystemTime(Date.UTC(2027, 1, 3, 17));
    await wait(60_000);
    expect(await about(1)).toContain("It's in January's egg count.");
  });

  describe('on the leaderboard', () => {
    const laid = (over: Partial<Flock> = {}) => savedFlock('Reba', {
      eggs: [{ color: 'blue', day: '2027-01-10', hen: 'h1' }], collected: 1, lastEggDay: '2027-01-10', months: { '2027-01': { eggs: 1, gold: 0 } }, ...over,
    });
    const row = (name: string, eggs: number, gold = 0) => ({ id: `r-${name}`, owner: `${name}'s P.`, hens: [{ name, breed: 'leghorn' }], eggs, gold });

    it('asks once, and joins and leaves', async () => {
      await visit();
      server.logIn(laid());
      await flushPromises();
      await openCard();
      expect(wrapper.text()).toContain("Want Reba on this month's leaderboard?");
      await press('Take a look');
      expect(wrapper.text()).toContain('January Egg Leaders');
      expect(button("Eggs from before you saved your hen don't count.")).toBeTruthy();
      expect(wrapper.text()).toContain("Nobody's on the board yet");
      await press('Put Reba on the board');
      await wait(500);
      expect(dialog()).toContain("Anyone will see your first name and last initial, and Reba's name, breed and eggs.");
      await confirm('Cancel');
      expect(server.saved!.board.on).toBe(false);
      await press('Put Reba on the board');
      await confirm('Put her on');
      expect(server.saved!.board.on).toBe(true);
      await press('Back to Reba');
      expect(wrapper.find('.hen-standing').attributes('aria-label')).toBe('On the January leaderboard with 1 egg');
      // It can't draw itself in here, so go by what the card asks of it.
      const tip = () => wrapper.findComponent({ name: 'BTooltip' });
      const shown = () => tip().props('modelValue');
      expect(shown()).toBe(false);
      await wrapper.find('.hen-standing').trigger('click');
      expect(shown()).toBe(true);
      await wait(5_000);
      expect(shown()).toBe(false);
      const over = (type: string, pointerType: string) =>
        wrapper.find('.hen-standing').element.dispatchEvent(Object.assign(new Event(type), { pointerType }));
      over('pointerenter', 'mouse');
      await flushPromises();
      expect(shown()).toBe(true);
      over('pointerleave', 'mouse');
      await flushPromises();
      expect(shown()).toBe(false);
      // A finger lifting right after a tap mustn't close it.
      await wrapper.find('.hen-standing').trigger('click');
      over('pointerleave', 'touch');
      await flushPromises();
      expect(shown()).toBe(true);
      await flip();
      await press('Take Reba off the board');
      await confirm('Cancel');
      expect(server.saved!.board.on).toBe(true);
      await press('Take Reba off the board');
      await confirm('Take her off');
      expect(server.saved!.board.on).toBe(false);
      await press('Back to Reba');
      expect(wrapper.find('.hen-standing').attributes('aria-label')).toBe('Not on the January leaderboard');
      expect(wrapper.text()).not.toContain("Want Reba on");
    });

    it('shares places between equal hens, and marks cartons and her own row', async () => {
      boardRows.rows = [row('Ann', 13), row('Bea', 9, 1), row('Cat', 9), { ...row('Reba', 9), id: 'mine' }, row('Eve', 2)];
      await visit();
      server.logIn(laid({ board: { on: true, id: 'mine', owner: 'Zoe Q.', hidden: false, announced: true } }));
      await flushPromises();
      await openCard();
      await flip();
      expect(wrapper.findAll('.hen-place').map(p => p.text())).toEqual(['1st', '2nd', '3rd', '3rd', '5th']);
      expect(wrapper.findAll('.hen-row').map(r => r.find('[aria-label="Filled a carton"]').exists())).toEqual([true, false, false, false, false]);
      expect(wrapper.find('.hen-row.mine').text()).toContain('Reba');
      expect(wrapper.findAll('.hen-row')[1]!.text()).toMatch(/9 eggs\s*1 gold$/);
      expect(wrapper.text()).not.toContain('Remove');
    });

    it('shows people with their hens, and older rows without a person', async () => {
      boardRows.rows = [
        { id: 'a', owner: 'Ann B.', hens: [{ name: 'Dolly', breed: 'silkie' }, { name: 'Pearl', breed: 'leghorn' }], eggs: 3, gold: 0 },
        { id: 'b', name: 'Mabel', breed: 'leghorn', eggs: 1, gold: 0 },
      ];
      keep();
      await visit();
      await openCard();
      await flip();
      const [first, second] = wrapper.findAll('.hen-row');
      expect(first!.text()).toMatch(/^Ann B\.\s*Dolly, Pearl\s*3/);
      expect(second!.text()).toMatch(/^A member\s*Mabel\s*1/);
    });

    it('does not rank one or two hens, and can fail politely', async () => {
      boardRows.rows = [row('Dolly', 1)];
      keep();
      await visit();
      await openCard();
      await flip();
      expect(wrapper.text()).toContain('Dolly has the yard to herself this month.');
      expect(wrapper.find('.hen-place').exists()).toBe(false);
      expect(button('Log in to put Dolly on the board')).toBeTruthy();
      await press('Back to Dolly');
      boardRows.fails = true;
      await flip();
      expect(wrapper.text()).toContain("wouldn't load");
    });

    it('lets an admin remove a name once they confirm, but not their own', async () => {
      admin = true;
      boardRows.rows = [row('Rude', 5), { ...row('Reba', 1), id: 'mine' }];
      await visit();
      server.logIn(laid({ board: { on: true, id: 'mine', owner: 'Zoe Q.', hidden: false, announced: true } }));
      await flushPromises();
      await openCard();
      await flip();
      expect(wrapper.find('.hen-row.mine').text()).not.toContain('Remove');
      hideHen.mockClear();
      await press("Remove Rude's P. (Rude) from the board");
      await wait(500);
      expect(dialog()).toContain("Remove Rude's P. from the leaderboard?");
      await confirm('Cancel');
      expect(hideHen).not.toHaveBeenCalled();
      await press("Remove Rude's P. (Rude) from the board");
      await confirm('Remove');
      expect(hideHen).toHaveBeenCalledWith('hideHen', { month: '2027-01', id: 'r-Rude' });
    });

    it('tells a hidden hen\'s owner the truth', async () => {
      await visit();
      server.logIn(laid({ board: { on: true, id: 'x', owner: 'Zoe Q.', hidden: true, announced: true } }));
      await flushPromises();
      await openCard();
      expect(wrapper.find('.hen-standing').attributes('aria-label')).toBe('Not shown on the January leaderboard');
      await flip();
      expect(wrapper.text()).toContain("Reba isn't being shown");
    });
  });
});
