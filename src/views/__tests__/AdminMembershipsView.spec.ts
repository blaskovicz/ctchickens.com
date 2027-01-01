import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createStore } from 'vuex';

const { call, docs } = vi.hoisted(() => ({ call: vi.fn(), docs: {} as Record<string, any[]> }));
vi.mock('../../firebase', () => ({ db: {}, functions: {} }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => call }));
vi.mock('../../firestoreReads', async (original) => ({
  ...(await original<typeof import('../../firestoreReads')>()),
  readOnce: async (name: string) => ({ docs: docs[name]!.map(d => ({ id: d.id, data: () => d })) }),
}));
vi.mock('firebase/firestore', () => ({
  collection: (_db: any, name: string) => name,
}));

import AdminMembershipsView from '../AdminMembershipsView.vue';

const listing = (id: string, account: object) => ({ id, profile: { businessName: id }, account: { status: 'published', ...account } });

async function mountView(isAdmin = true) {
  const wrapper = mount(AdminMembershipsView, {
    global: { plugins: [createStore({ getters: { isAdmin: () => isAdmin, authReady: () => true } })], stubs: { teleport: true, RouterLink: true } },
  });
  await flushPromises();
  return wrapper;
}
const button = (w: any, text: string) => w.findAll('button').find((b: any) => b.text().includes(text));

describe('AdminMembershipsView', () => {
  beforeEach(() => {
    call.mockReset().mockResolvedValue({ data: { applied: true } });
    docs.directory_members = [
      listing('founder', { isVerified: true, foundingMember: 3 }),
      listing('newer', { isVerified: true }),
      listing('plain', { isVerified: false }),
    ];
    docs.memberships = [];
  });

  it('shows nothing to people who are not admins', async () => {
    const w = await mountView(false);
    expect(w.text()).toContain('Access Denied');
    expect(w.text()).not.toContain('Memberships');
  });

  it('offers Try Again, not "Access Denied", when the account could not be loaded', () => {
    const w = mount(AdminMembershipsView, {
      global: { plugins: [createStore({ getters: { isAdmin: () => false, authReady: () => true, isLoggedIn: () => true } })], stubs: { teleport: true } },
    });
    expect(w.text()).toContain('Try Again');
    expect(w.text()).not.toContain('Access Denied');
  });

  it('sets up only verified farms that have no record', async () => {
    docs.memberships = [{ id: 'newer', plan: null, comp: false, paidThrough: null, log: [{ id: 'p1', type: 'payment', date: '2026-12-01' }] }];
    const w = await mountView();
    await button(w, 'Set up existing members').trigger('click');
    await flushPromises();
    expect(call.mock.calls.map(c => c[0])).toEqual([
      expect.objectContaining({ slug: 'founder', action: 'import', memberSince: 2026 }),
    ]);
  });

  it('records a founder payment at $25, once, even on a double submit', async () => {
    const w = await mountView();
    await w.find('[data-test="farm-founder"]').findAll('button').find(b => b.text() === 'Record payment')!.trigger('click');
    await flushPromises();
    expect((w.find('#m-amount').element as HTMLInputElement).value).toBe('25.00');
    expect(w.find('#m-plan').attributes('disabled')).toBeDefined();
    // Backfills must not default to today
    expect((w.find('#m-date').element as HTMLInputElement).value).toBe('');
    await w.find('#m-date').setValue('2026-03-14');
    expect(w.find('[data-test="period"]').text()).toBe('Covers Mar 14, 2026 to Mar 14, 2027.');
    await w.find('#m-method').setValue('venmo');
    w.find('form').trigger('submit');
    w.find('form').trigger('submit');
    await flushPromises();
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]![0]).toMatchObject({
      slug: 'founder', action: 'payment', date: '2026-03-14', plan: 'founder', amountCents: 2500, method: 'venmo',
    });
  });

  it('fills in the amount for each founder, not just the first', async () => {
    docs.directory_members!.push(listing('founder-two', { isVerified: true, foundingMember: 4 }));
    const w = await mountView();
    for (const slug of ['founder', 'founder-two']) {
      await w.find(`[data-test="farm-${slug}"]`).findAll('button').find(b => b.text() === 'Record payment')!.trigger('click');
      await flushPromises();
      expect((w.find('#m-amount').element as HTMLInputElement).value).toBe('25.00');
    }
  });

  it('offers setup again after an import was undone', async () => {
    docs.directory_members = [listing('newer', { isVerified: true })];
    docs.memberships = [{ id: 'newer', plan: null, comp: false, paidThrough: null, log: [{ id: 'i1', type: 'imported', date: '2026-12-24', undoneAt: 'x' }] }];
    expect((await mountView()).find('[data-test="import"]').exists()).toBe(true);
  });

  it('says when a payment ends a free membership', async () => {
    docs.memberships = [{ id: 'newer', plan: 'standard', comp: true, paidThrough: null, log: [] }];
    const w = await mountView();
    await w.find('[data-test="farm-newer"]').findAll('button').find(b => b.text() === 'Record payment')!.trigger('click');
    await flushPromises();
    expect(w.text()).toContain('This ends their free membership.');
  });

  it('keeps the dialog open and explains when saving fails', async () => {
    call.mockRejectedValue(new Error('Record payments in date order.'));
    const w = await mountView();
    await w.find('[data-test="farm-founder"]').findAll('button').find(b => b.text() === 'Record payment')!.trigger('click');
    await w.find('#m-date').setValue('2026-03-14');
    await w.find('#m-method').setValue('cash');
    await w.find('form').trigger('submit');
    await flushPromises();
    expect(w.text()).toContain('Record payments in date order.');
  });

  describe('thanking the owner', () => {
    const paid = (over = {}) => ({
      id: 'newer', plan: 'standard', comp: false, paidThrough: '2099-01-17',
      log: [{ id: 'p1', type: 'payment', date: '2026-12-01', amountCents: 4900, method: 'venmo', periodStart: '2026-12-01', periodEnd: '2099-01-17', note: '', before: {}, ...over }],
    });
    const openPayment = async (w: any, slug = 'newer') => {
      await w.find(`[data-test="farm-${slug}"]`).findAll('button').find((b: any) => b.text() === 'Record payment')!.trigger('click');
      await flushPromises();
    };
    const box = (w: any) => w.find('#m-thanks').element as HTMLInputElement;
    const submit = async (w: any) => {
      await w.find('#m-method').setValue('paypal');
      await w.find('form').trigger('submit');
      await flushPromises();
      return call.mock.calls[0]![0];
    };

    it('is on by default and can be turned off', async () => {
      docs.directory_members = [listing('newer', { isVerified: true, ownerUid: 'ruth' })];
      docs.memberships = [paid()];
      const w = await mountView();
      await openPayment(w);
      expect(box(w).checked).toBe(true);
      await w.find('#m-thanks').setValue(false);
      expect(await submit(w)).toMatchObject({ thankYou: false });

      call.mockClear();
      await openPayment(w);
      expect(await submit(w)).toMatchObject({ action: 'payment', thankYou: true });
    });

    it('is not offered for a farm nobody has claimed', async () => {
      docs.memberships = [paid()];
      const w = await mountView();
      await openPayment(w);
      expect(box(w).disabled).toBe(true);
      expect(w.text()).toContain('no one has claimed this farm yet');
      expect(await submit(w)).toMatchObject({ thankYou: false });
    });

    it('is off when filling in an old payment, and for one that already ran out', async () => {
      docs.directory_members = [listing('newer', { isVerified: true, ownerUid: 'ruth' })];
      const w = await mountView();
      await openPayment(w);
      expect(box(w).checked).toBe(false);
      await w.find('#m-thanks').setValue(true);
      await w.find('#m-date').setValue('2021-03-14');
      expect(box(w).checked).toBe(false);
      expect(w.text()).toContain('this payment has already run out');
    });

    it.each([
      [['email', 'chat'], 'Thank-you sent by email and chat'],
      [['chat'], 'Thank-you sent by chat only'],
      [[], 'Thank-you not sent'],
    ])('shows %j in the history', async (thankYou, text) => {
      docs.memberships = [paid({ thankYou })];
      const w = await mountView();
      await button(w, 'History').trigger('click');
      expect(w.find('[data-test="thank-you"]').text()).toBe(text);
      await button(w, 'Undo last entry').trigger('click');
      await flushPromises();
      expect(w.text().includes('They were already thanked')).toBe(thankYou.length > 0);
    });
  });
});
