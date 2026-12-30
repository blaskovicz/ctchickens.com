import { describe, it, expect, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createStore } from 'vuex';
import { createRouter, createMemoryHistory } from 'vue-router';
import BreederTable from '../BreederTable.vue';

const member = (name: string, tags?: string[]) => ({
  id: name, name, tags, location: 'Wilton', selling: 'Ask us', category: 'farm',
  verified: false, contact_link: null, info_link: null, updated: '2026-12-01', featured: false, reviews: []
});

const members = [
  member('Pond Place', ['Duck', 'hatching eggs']),
  member('Grain Shop', ['Feed', 'duck']),
  member('Plain Farm')
];

const mountTable = async (url = '/directory') => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/directory', name: 'directory', component: BreederTable },
      { path: '/directory/:slug', name: 'breeder-profile', component: { template: '<div />' } }
    ]
  });
  router.push(url);
  await router.isReady();
  const store = createStore({ getters: { allBreeders: () => members, directoryStatus: () => 'ready' } });
  const wrapper = mount(BreederTable, {
    global: { plugins: [router, store], stubs: { ContactButton: true, BreederGallery: true } }
  });
  return { wrapper, router };
};

const listed = (wrapper: any) => members.map(m => m.name).filter(n => wrapper.find('tbody').text().includes(n));

describe('BreederTable tags', () => {
  let ctx: Awaited<ReturnType<typeof mountTable>>;
  beforeEach(async () => { ctx = await mountTable(); });

  it('lists popular tags, merging spellings', () => {
    const labels = ctx.wrapper.findAll('.popular-tags .tag-chip').map(c => c.text().toLowerCase());
    expect(labels).toEqual(['duck', 'feed', 'hatching eggs']);
  });

  it('finds members by tag in text search', async () => {
    await ctx.wrapper.find('input[type="text"]').setValue('hatching');
    expect(listed(ctx.wrapper)).toEqual(['Pond Place']);
  });

  it('filters by a clicked tag and clears it on a second click', async () => {
    await ctx.wrapper.find('.popular-tags .tag-chip').trigger('click');
    await flushPromises();
    expect(ctx.router.currentRoute.value.query.tag).toBe('duck');
    expect(listed(ctx.wrapper)).toEqual(['Pond Place', 'Grain Shop']);

    await ctx.wrapper.find('.popular-tags .tag-chip.active').trigger('click');
    await flushPromises();
    expect(listed(ctx.wrapper)).toHaveLength(3);
  });

  it('opens already filtered from a shared link', async () => {
    const { wrapper } = await mountTable('/directory?tag=FEED');
    expect(listed(wrapper)).toEqual(['Grain Shop']);
    expect(wrapper.text()).toContain('tagged Feed');
  });
});
