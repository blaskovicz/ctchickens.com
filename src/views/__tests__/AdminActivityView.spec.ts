import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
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

async function mountView(isAdmin = true) {
  const wrapper = mount(AdminActivityView, {
    global: {
      plugins: [createStore({ getters: { isAdmin: () => isAdmin, authReady: () => true } })],
      stubs: { RouterLink: { template: '<a><slot /></a>' } },
    },
  });
  await flushPromises();
  return wrapper;
}
type View = Awaited<ReturnType<typeof mountView>>;
const people = (w: View) => w.findAll('[data-test="item"] .fw-semibold').map(e => e.text());

describe('AdminActivityView', () => {
  beforeEach(() => {
    loadActivity.mockReset().mockResolvedValue({
      items: [
        item('feeders', 'ad-approved', '2027-01-09', 'Dana', { hasPhoto: true }),
        item('coop', 'ad-approved', '2027-01-14', 'Dana', { hasPhoto: true }),
        item('eggs', 'ad-approved', '2027-01-12', 'Lena', { hasPhoto: true }),
        item('wanted', 'ad-approved', '2027-01-11', 'Owen'),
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

  it('lists everyone who posted an approved ad with a photo, once each', async () => {
    const w = await mountView();
    expect(people(w)).toEqual(['Dana', 'Lena', 'Owen', 'Cal', 'Dana', 'Admin']);
    await w.find('#a-show').setValue('ad-approved');
    await w.find('#a-photo').setValue(true);
    expect(people(w)).toEqual(['Dana', 'Lena', 'Dana']);
    await w.find('#a-one').setValue(true);
    expect(people(w)).toEqual(['Dana', 'Lena']);
    expect(w.find('[data-test="count"]').text()).toBe('2 people');
  });

  it("leaves out an admin's own edits when counting people", async () => {
    const w = await mountView();
    await w.find('#a-one').setValue(true);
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
    await w.find('#a-from').setValue('2027-01-01');
    await flushPromises();
    expect(loadActivity).toHaveBeenLastCalledWith('2027-01-01', '2027-01-31');
    loadActivity.mockClear();
    await w.find('#a-from').setValue('2027-02-01');
    await flushPromises();
    expect(loadActivity).not.toHaveBeenCalled();
    expect(w.text()).toContain('Choose a start date');
    expect(people(w)).toEqual([]);
  });

  it('ignores a slow answer for dates that were since changed', async () => {
    const w = await mountView();
    let answerOld!: (a: object) => void;
    loadActivity.mockReturnValueOnce(new Promise(r => { answerOld = r; }));
    await w.find('#a-to').setValue('2027-01-31');
    loadActivity.mockResolvedValueOnce({ items: [item('new', 'ad-approved', '2027-01-02', 'New')], conversations: [] });
    await w.find('#a-from').setValue('2027-01-01');
    await flushPromises();
    answerOld({ items: [item('old', 'ad-approved', '2026-12-02', 'Old')], conversations: [] });
    await flushPromises();
    expect(people(w)).toEqual(['New']);
  });

  it('says so when loading fails, instead of showing an empty list', async () => {
    loadActivity.mockRejectedValue(new Error('The connection was lost.'));
    const w = await mountView();
    expect(w.text()).toContain("Couldn't load activity: The connection was lost.");
    expect(w.text()).not.toContain('No activity matches');
  });
});
