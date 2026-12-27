import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { createStore } from 'vuex';

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../../firebase', () => ({ db: {}, functions: {} }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => call }));
vi.mock('../../composables/useSupport', () => ({ useSupport: () => ({ contactSupport: vi.fn() }) }));

import FarmMembership from '../FarmMembership.vue';
import MyFarms from '../MyFarms.vue';

const summary = {
  plan: 'founder', comp: false, paidThrough: '2027-01-17', payTo: null as object | null,
  payments: [{ date: '2026-01-17', amountCents: 2500, method: 'paypal' }],
};
const payTo = { venmo: 'someone', email: 'pay@example.com' };
const show = async (over: object, verified = true) => {
  call.mockResolvedValue({ data: { 'pond-place': { ...summary, ...over } } });
  const w = mount(FarmMembership, { props: { slug: 'pond-place', farmName: "Pond's Place", verified } });
  await flushPromises();
  return w;
};

beforeEach(() => {
  call.mockReset();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-01T17:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); });

describe('FarmMembership', () => {
  it('shows the paid-through date, rate and history without asking for money', async () => {
    const w = await show({});
    expect(w.text()).toContain('Paid through Jan 17, 2027 · $25/yr');
    expect(w.text()).toContain('Jan 17, 2026 · $25 · PayPal');
    expect(w.text()).not.toContain('Payment note');
  });

  it('copies the PayPal and Zelle address and the note separately', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.setSystemTime(new Date('2026-12-27T17:00:00Z'));
    const w = await show({ payTo });
    expect(w.text()).toContain('Or send $25 by PayPal or Zelle to pay@example.com');
    const [note, email] = w.findAll('button');
    await email!.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenLastCalledWith('pay@example.com');
    expect([note!.text(), email!.text()]).toEqual(['Copy', 'Copied']);
    await note!.trigger('click');
    expect(writeText).toHaveBeenLastCalledWith("Pond's Place membership 2027");
    vi.unstubAllGlobals();
  });

  it('fills in the Venmo amount and note when due', async () => {
    vi.setSystemTime(new Date('2026-12-27T17:00:00Z'));
    const w = await show({ payTo });
    expect(w.text()).toContain('Your membership is due Jan 17, 2027');
    const url = new URL(w.find('a.btn').attributes('href')!);
    expect(url.pathname).toBe('/someone');
    expect(url.searchParams.get('amount')).toBe('25.00');
    expect(url.searchParams.get('note')).toBe("Pond's Place membership 2027");
  });

  it('says when a membership was due or has ended', async () => {
    vi.setSystemTime(new Date('2027-02-01T17:00:00Z'));
    expect((await show({ payTo })).text()).toContain('Your membership was due Jan 17, 2027');
    const ended = await show({ paidThrough: null, payTo }, false);
    expect(ended.text()).toContain('Your membership has ended');
    expect(ended.text()).toContain('founder rate');
  });

  it('shows nothing to farms that were never members, and no price to free members', async () => {
    expect((await show({ paidThrough: null, payments: [], plan: 'standard' }, false)).text()).toBe('');
    expect((await show({ comp: true, paidThrough: null, payments: [] })).text()).toBe('Free membership');
  });
});

describe('MyFarms', () => {
  const mountFarms = async (farms: object[]) => {
    const store = createStore({ getters: { myBreeders: () => farms, allBreeders: () => [{}] } });
    const w = mount(MyFarms, { global: { plugins: [store], stubs: { RouterLink: RouterLinkStub } } });
    await flushPromises();
    return w;
  };

  it('links each farm and shows due dates for verified ones only', async () => {
    call.mockResolvedValue({ data: { 'pond-place': summary } });
    const w = await mountFarms([
      { id: 'pond-place', name: 'Pond Place (Sam)', verified: true, status: 'published' },
      { id: 'new-farm', name: 'New Farm', verified: false, status: 'draft' },
    ]);
    expect(call).toHaveBeenCalledWith({ slugs: ['pond-place'] });
    expect(w.findAllComponents(RouterLinkStub).map(l => l.props('to'))).toEqual(['/directory/pond-place', '/get-listed/new-farm']);
    expect(w.text()).toContain('Membership paid through Jan 17, 2027');
  });

  it('still lists farms when memberships fail to load, and is hidden with none', async () => {
    call.mockRejectedValue(new Error('offline'));
    expect((await mountFarms([{ id: 'a', name: 'A Farm', verified: true, status: 'published' }])).text()).toContain('A Farm');
    expect((await mountFarms([])).text()).toBe('');
  });
});
