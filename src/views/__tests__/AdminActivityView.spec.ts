import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createStore } from 'vuex';

const { loadActivity } = vi.hoisted(() => ({ loadActivity: vi.fn() }));
vi.mock('../../firebase', () => ({ db: {} }));
vi.mock('../../activity', async (original) => ({
  ...(await original<typeof import('../../activity')>()),
  loadActivity,
}));

import AdminActivityView from '../AdminActivityView.vue';

const item = (id: string, kind: string, day: string, person: string, more: object = {}) => ({
  id, kind, day, at: Date.parse(day), personId: person, person, subject: id, link: null, hasPhoto: false, ...more,
});
const talk = (day: string, from: string, to: string, sentByFarm: boolean, count: number) =>
  ({ day, at: Date.parse(day) + 1, from, to, aboutAd: false, sentByFarm, count });

async function mountView(isAdmin = true, address = '/admin/activity') {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:any(.*)*', component: {} }] });
  await router.push(address);
  const wrapper = mount(AdminActivityView, {
    global: {
      plugins: [router, createStore({ getters: { isAdmin: () => isAdmin, authReady: () => true } })],
    },
  });
  await flushPromises();
  return wrapper;
}
type View = Awaited<ReturnType<typeof mountView>>;
const dateWarning = (w: View) => w.text().includes('Choose a start date');
const people = (w: View) => w.findAll('[data-test="item"] .fw-semibold').map(e => e.text());

describe('AdminActivityView', () => {
  beforeEach(() => {
    loadActivity.mockReset().mockResolvedValue({
      items: [
        item('feeders', 'ad-posted', '2027-01-09', 'Dana', { hasPhoto: true }),
        item('coop', 'ad-posted', '2027-01-14', 'Dana', { hasPhoto: true }),
        item('eggs', 'ad-posted', '2027-01-12', 'Lena', { hasPhoto: true }),
        item('wanted', 'ad-posted', '2027-01-11', 'Owen'),
        item('phones', 'ad-rejected', '2027-01-10', 'Cal', { hasPhoto: true }),
        item('Stone Ridge', 'farm-updated', '2027-01-08', 'Admin', { personId: null }),
      ],
      conversations: [
        talk('2027-01-14', 'Priya', 'Maple Hollow', false, 6),
        talk('2027-01-14', 'Maple Hollow', 'Priya', true, 4),
        talk('2027-01-14', 'Stone Ridge', 'Lena', true, 1),
      ],
    });
  });

  it('loads and shows nothing for people who are not admins', async () => {
    const w = await mountView(false);
    expect(w.text()).toContain('Access Denied');
    expect(w.text()).not.toContain('Activity');
    expect(loadActivity).not.toHaveBeenCalled();
  });

  it('lists everyone who posted an ad with a photo, once each', async () => {
    const w = await mountView();
    expect(people(w)).toEqual(['Dana', 'Lena', 'Owen', 'Cal', 'Dana', 'Admin']);
    await w.find('#a-show').setValue('ad-posted');
    await flushPromises();
    await w.find('#a-photo').setValue(true);
    await flushPromises();
    expect(people(w)).toEqual(['Dana', 'Lena', 'Dana']);
    await w.find('#a-one').setValue(true);
    await flushPromises();
    expect(people(w)).toEqual(['Dana', 'Lena']);
    expect(w.find('[data-test="count"]').text()).toBe('2 people');
  });

  it("leaves out an admin's own edits when counting people", async () => {
    const w = await mountView();
    await w.find('#a-one').setValue(true);
    await flushPromises();
    expect(people(w)).toEqual(['Dana', 'Lena', 'Owen', 'Cal']);
    expect(w.find('[data-test="messages"]').exists()).toBe(false);
  });

  it("adds up a day's messages and opens the details", async () => {
    const w = await mountView();
    const day = w.find('[data-test="messages"]');
    expect(day.text()).toContain('11 messages');
    expect(day.text()).toContain('Farms sent 5, users sent 6');
    expect(day.find('li').exists()).toBe(false);
    await day.find('button').trigger('click');
    expect(day.findAll('li')).toHaveLength(3);
    await w.find('#a-search').setValue('lena');
    expect(w.find('[data-test="messages"]').text()).toContain('1 message');
    expect(people(w)).toEqual(['Lena']);
  });

  it('reloads for new dates, but not for a range that makes no sense', async () => {
    const w = await mountView();
    await w.find('#a-to').setValue('2027-01-31');
    await flushPromises();
    await w.find('#a-from').setValue('2027-01-01');
    await flushPromises();
    expect(loadActivity).toHaveBeenLastCalledWith('2027-01-01', '2027-01-31');
    expect(dateWarning(w)).toBe(false);
    loadActivity.mockClear();
    await w.find('#a-from').setValue('2027-02-01');
    await flushPromises();
    expect(loadActivity).not.toHaveBeenCalled();
    expect(dateWarning(w)).toBe(true);
    expect(people(w)).toEqual([]);
  });

  it('leaves a cleared date empty instead of putting the default back', async () => {
    const w = await mountView();
    expect(dateWarning(w)).toBe(false);
    loadActivity.mockClear();
    await w.find('#a-from').setValue('');
    await flushPromises();
    expect((w.find('#a-from').element as HTMLInputElement).value).toBe('');
    expect(dateWarning(w)).toBe(true);
    expect(loadActivity).not.toHaveBeenCalled();
  });

  it.each(['Refresh', 'Reset filters'])('moves on to today with %s when left open overnight', async (name) => {
    vi.useFakeTimers({ now: new Date('2027-01-31T20:00:00Z'), toFake: ['Date'] });
    try {
      const w = await mountView(true, '/admin/activity?show=ad-posted');
      expect(loadActivity).toHaveBeenLastCalledWith('2027-01-01', '2027-01-31');
      vi.setSystemTime(new Date('2027-02-01T20:00:00Z'));
      await w.findAll('button').find(b => b.text() === name)!.trigger('click');
      await flushPromises();
      expect(loadActivity).toHaveBeenLastCalledWith('2027-01-02', '2027-02-01');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a slow answer for dates that were since changed', async () => {
    const w = await mountView();
    let answerOld!: (a: object) => void;
    loadActivity.mockReturnValueOnce(new Promise(r => { answerOld = r; }));
    await w.find('#a-to').setValue('2027-01-31');
    await flushPromises();
    loadActivity.mockResolvedValueOnce({ items: [item('new', 'ad-posted', '2027-01-02', 'New')], conversations: [] });
    await w.find('#a-from').setValue('2027-01-01');
    await flushPromises();
    answerOld({ items: [item('old', 'ad-posted', '2026-12-02', 'Old')], conversations: [] });
    await flushPromises();
    expect(people(w)).toEqual(['New']);
  });

  it('opens with the filters in the address', async () => {
    const w = await mountView(true, '/admin/activity?show=ad-posted&from=2027-01-01&to=2027-01-31&photo=1&one=1');
    expect(loadActivity).toHaveBeenCalledExactlyOnceWith('2027-01-01', '2027-01-31');
    expect((w.find('#a-show').element as HTMLSelectElement).value).toBe('ad-posted');
    expect((w.find('#a-from').element as HTMLInputElement).value).toBe('2027-01-01');
    expect(people(w)).toEqual(['Dana', 'Lena']);
  });

  it('keeps the address up to date, but never puts a searched name in it', async () => {
    const w = await mountView();
    const address = () => w.vm.$route.fullPath;
    expect(address()).toBe('/admin/activity');
    await w.find('#a-show').setValue('ad-posted');
    await flushPromises();
    await w.find('#a-photo').setValue(true);
    await flushPromises();
    await w.find('#a-search').setValue('dana');
    await flushPromises();
    expect(people(w)).toEqual(['Dana', 'Dana']);
    expect(address()).toBe('/admin/activity?show=ad-posted&photo=1');
    await w.find('#a-photo').setValue(false);
    await flushPromises();
    await w.find('#a-show').setValue('');
    await flushPromises();
    expect(address()).not.toContain('photo');
    expect(loadActivity).toHaveBeenCalledTimes(1);
  });

  it('resets every filter, including the search, and only offers to when one is set', async () => {
    const reset = () => w.findAll('button').find(b => b.text() === 'Reset filters');
    const w = await mountView();
    const defaults = loadActivity.mock.calls[0];
    expect(reset()).toBeUndefined();
    await w.find('#a-search').setValue('dana');
    expect(reset()).toBeDefined();
    await w.vm.$router.push('/admin/activity?show=ad-posted&from=2027-01-01&to=2027-01-31&photo=1&one=1');
    await flushPromises();
    await reset()!.trigger('click');
    await flushPromises();
    expect(w.vm.$route.fullPath).toBe('/admin/activity');
    expect((w.find('#a-search').element as HTMLInputElement).value).toBe('');
    expect(loadActivity).toHaveBeenLastCalledWith(...defaults!);
    expect(people(w)).toHaveLength(6);
    expect(reset()).toBeUndefined();
  });

  it('goes back to everything when the menu link clears the filters', async () => {
    const w = await mountView(true, '/admin/activity?show=ad-rejected');
    expect(people(w)).toEqual(['Cal']);
    await w.vm.$router.push('/admin/activity');
    await flushPromises();
    expect(people(w)).toHaveLength(6);
  });

  it("doesn't offer or apply filters that would hide every message", async () => {
    const w = await mountView(true, '/admin/activity?show=messages&photo=1&one=1');
    expect(w.find('#a-photo').exists()).toBe(false);
    expect(w.find('#a-one').exists()).toBe(false);
    expect(w.find('[data-test="count"]').text()).toBe('1 day');
    expect(w.find('[data-test="messages"]').exists()).toBe(true);
    await w.find('#a-show').setValue('farm-updated');
    await flushPromises();
    expect(w.find('#a-photo').exists()).toBe(true);
    expect(people(w)).toEqual([]);
  });

  it('says so when loading fails, instead of showing an empty list', async () => {
    loadActivity.mockRejectedValue(new Error('The connection was lost.'));
    const w = await mountView();
    expect(w.text()).toContain("Couldn't load activity: The connection was lost.");
    expect(w.text()).not.toContain('No activity matches');
  });
});
