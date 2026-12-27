import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { createStore } from 'vuex';

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('../../firebase', () => ({ db: {}, functions: {} }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => call }));
vi.mock('../../composables/useSupport', () => ({ useSupport: () => ({ contactSupport: vi.fn() }) }));

import FarmMembership from '../FarmMembership.vue';
import PaymentOption from '../PaymentOption.vue';
import MyFarms from '../MyFarms.vue';

const summary = {
  plan: 'founder', comp: false, paidThrough: '2027-01-17', payTo: null as object | null,
  payments: [{ date: '2026-01-17', amountCents: 2500, method: 'paypal' }],
};
const payTo = { venmo: 'someone', paypal: 'somebody', zelle: 'pay@example.com' };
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
  it('shows the paid-through date, rate and last payment without asking for money', async () => {
    const w = await show({});
    expect(w.text()).toContain("You're all set through Jan 17, 2027");
    expect(w.text()).toContain('founder rate is $25 a year');
    expect(w.text()).toContain('Last membership payment: Jan 17, 2026 via PayPal.');
    expect(w.text()).not.toContain('Venmo');
  });

  it('leads with the way they paid last time', async () => {
    vi.setSystemTime(new Date('2026-12-27T17:00:00Z'));
    const order = async (method: string) => {
      const w = await show({ payTo, payments: [{ ...summary.payments[0], method }] });
      return w.findAllComponents(PaymentOption).map(o => [o.props('method'), o.props('primary')]);
    };
    expect(await order('paypal')).toEqual([['paypal', true], ['venmo', false], ['zelle', false]]);
    expect(await order('zelle')).toEqual([['zelle', true], ['venmo', false], ['paypal', false]]);
    expect(await order('venmo')).toEqual([['venmo', true], ['paypal', false], ['zelle', false]]);
    expect(await order('cash')).toEqual([['venmo', true], ['paypal', false], ['zelle', false]]);
  });

  it('asks for the note once, and copies the note or the Zelle address', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.setSystemTime(new Date('2026-12-27T17:00:00Z'));
    const w = await show({ payTo });
    expect(w.text().match(/farm name and year/g)).toHaveLength(1);
    expect(w.text()).toContain('Send $25 by Zelle to pay@example.com');
    const [note, zelle] = w.findAll('button');
    await note!.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenLastCalledWith("Pond's Place membership 2027");
    expect([note!.text(), zelle!.text()]).toEqual(['Copied', 'Copy']);
    await zelle!.trigger('click');
    expect(writeText).toHaveBeenLastCalledWith('pay@example.com');
    vi.unstubAllGlobals();
  });

  it('fills in the amount, and the note for Venmo', async () => {
    vi.setSystemTime(new Date('2026-12-27T17:00:00Z'));
    const w = await show({ payTo });
    expect(w.text()).toContain('Your membership is up for renewal on Jan 17, 2027');
    expect(w.text()).toContain('Renew for another year at your founder rate of $25.');
    // The last payment comes first, so they know why we're asking.
    expect(w.text().indexOf('Last membership payment')).toBeLessThan(w.text().indexOf('Pay $25'));
    const [paypal, venmo] = w.findAll('a.btn').map(a => new URL(a.attributes('href')!));
    expect(paypal!.href).toBe('https://paypal.me/somebody/25.00USD');
    expect(venmo!.pathname).toBe('/someone');
    expect(venmo!.searchParams.get('amount')).toBe('25.00');
    expect(venmo!.searchParams.get('note')).toBe("Pond's Place membership 2027");
  });

  it('says when a membership was due or has ended', async () => {
    vi.setSystemTime(new Date('2027-02-01T17:00:00Z'));
    expect((await show({ payTo })).text()).toContain('Your membership was up for renewal on Jan 17, 2027');
    const ended = await show({ paidThrough: null, payTo }, false);
    expect(ended.text()).toContain('Your membership has ended');
    expect(ended.text()).toContain('founder rate');
  });

  it('shows nothing to farms that were never members, and no price to free members', async () => {
    expect((await show({ paidThrough: null, payments: [], plan: 'standard' }, false)).text()).toBe('');
    const free = (await show({ comp: true, paidThrough: null, payments: [] })).text();
    expect(free).toContain('Your membership is free');
    expect(free).not.toContain('$');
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
