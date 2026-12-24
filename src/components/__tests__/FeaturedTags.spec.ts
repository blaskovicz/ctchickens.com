import { describe, it, expect } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createStore } from 'vuex';
import { createRouter, createMemoryHistory } from 'vue-router';
import FeaturedBreeder from '../FeaturedBreeder.vue';
import FeaturedBreederBanner from '../FeaturedBreederBanner.vue';

const page = { template: '<div />' };

const mountFeatured = async (component: any, tags?: string[]) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: page },
      { path: '/directory', name: 'directory', component: page },
      { path: '/directory/:slug', name: 'breeder-profile', component: page },
      { path: '/get-listed', component: page }
    ]
  });
  await router.push('/');
  const store = createStore({
    getters: {
      featuredBreeder: () => ({ id: 'pond-place', name: 'Pond Place', location: 'Wilton', selling: 'Ducks', category: 'farm', verified: true, reviews: [], tags })
    }
  });
  const wrapper = mount(component, {
    global: { plugins: [router, store], stubs: { ContactButton: true, ViewProfileButton: true, BreederGallery: true } }
  });
  return { wrapper, router };
};

describe.each([
  ['home page banner', FeaturedBreederBanner],
  ['directory card', FeaturedBreeder]
])('Featured member tags: %s', (_name, component) => {
  it('opens the tag, not the profile the whole card links to', async () => {
    const { wrapper, router } = await mountFeatured(component, ['Duck', 'Feed']);
    await wrapper.find('.tag-chip').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe('/directory?tag=duck');
  });

  it('shows five tags at most, and nothing for members without tags', async () => {
    const many = await mountFeatured(component, ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(many.wrapper.findAll('.tag-chip')).toHaveLength(5);
    expect(many.wrapper.text()).toContain('+2 more');
    const none = await mountFeatured(component);
    expect(none.wrapper.find('.tag-chip').exists()).toBe(false);
  });
});
