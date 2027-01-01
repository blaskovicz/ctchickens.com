import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { useLazyHen } from '../useLazyHen';

const loaded = vi.hoisted(() => vi.fn());
vi.mock('../../components/PetHen.vue', () => {
  loaded();
  return { default: { template: '<p>hen</p>' } };
});

const page = { template: '<div/>' };
const Site = {
  setup: () => useLazyHen(),
  template: '<div><i v-if="keptHen"/><component :is="PetHen" v-if="PetHen" /></div>',
};

const open = async (path: string) => {
  const history = createMemoryHistory();
  history.replace(path);
  const router = createRouter({
    history,
    routes: [{ path: '/', name: 'home', component: page }, { path: '/inbox', name: 'inbox', component: page }],
  });
  const wrapper = mount(Site, { global: { plugins: [router] } });
  await router.isReady();
  return { router, wrapper };
};

describe('useLazyHen', () => {
  beforeEach(() => localStorage.clear());

  it('fetches her only on a page she visits, and after the page is ready', async () => {
    let idle = () => {};
    vi.stubGlobal('requestIdleCallback', (go: () => void) => { idle = go; });
    const { router, wrapper } = await open('/inbox');
    idle();
    expect(loaded).not.toHaveBeenCalled();
    await router.push('/');
    expect(loaded).not.toHaveBeenCalled();
    idle();
    await vi.waitFor(() => expect(wrapper.text()).toBe('hen'));
    vi.unstubAllGlobals();
  });

  it('holds her place in the top bar only if she has been kept', async () => {
    expect((await open('/inbox')).wrapper.find('i').exists()).toBe(false);
    localStorage.setItem('pet-hen', '{"hen":null,"shooed":true}');
    expect((await open('/inbox')).wrapper.find('i').exists()).toBe(false);
    localStorage.setItem('pet-hen', '{"hen":{"name":"Dolly"}}');
    expect((await open('/inbox')).wrapper.find('i').exists()).toBe(true);
  });
});
