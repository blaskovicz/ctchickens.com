import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createStore } from 'vuex';
import { createRouter, createMemoryHistory } from 'vue-router';
import ShareFarmModal from '../ShareFarmModal.vue';
import FarmFlyerView from '../../views/FarmFlyerView.vue';
import FarmQrCode from '../FarmQrCode.vue';

const trackEvent = vi.hoisted(() => vi.fn());
vi.mock('../../firebase', () => ({ trackEvent }));

const LINK = 'https://ctchickens.com/directory/casita-farms';
const farm = {
  id: 'casita-farms', name: 'Casita Farms (Jane)', location: 'Torrington, CT', selling: '', category: 'breeder',
  verified: true, contact_link: null, info_link: null, updated: '', featured: false, reviews: [],
  tags: ['Silkies', 'silkies', 'Eggs', 'c', 'd', 'e', 'f', 'g'],
};

async function mountAt(component: any, path: string, props = {}, breeder: any = farm) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/directory/:slug', component: { template: '<div/>' } },
      { path: '/directory/:slug/flyer', name: 'farm-flyer', component: FarmFlyerView },
    ],
  });
  await router.push(path);
  const store = createStore({ getters: { allBreeders: () => [breeder] } });
  const wrapper = mount(component, { props, global: { plugins: [router, store], stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}

const mountModal = () => mountAt(ShareFarmModal, '/directory/casita-farms', { breeder: farm, modelValue: true });

describe('ShareFarmModal', () => {
  const writeText = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });

  it('offers the QR code, Facebook and the flyer for this farm', async () => {
    const w = await mountModal();
    expect(w.find('svg').attributes('aria-label')).toBe(`QR code for ${LINK}`);
    expect(w.findComponent(FarmQrCode).props('url')).toBe(`${LINK}?utm_source=share_dialog&utm_medium=qr`);
    expect(w.text()).toContain('Find me on our local marketplace:');
    expect(w.find('a[href*="facebook.com"]').attributes('href')).toContain(encodeURIComponent(LINK));
    expect(w.findAll('a').some(a => a.attributes('href') === '/directory/casita-farms/flyer')).toBe(true);
  });

  it('copies the link', async () => {
    writeText.mockResolvedValue(undefined);
    const w = await mountModal();
    await w.findAll('button').find(b => b.text().includes('Copy link'))!.trigger('click');
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith(LINK);
    expect(w.text()).toContain('Copied');
    expect(trackEvent).toHaveBeenCalledWith('share', { method: 'copy_link', breeder_id: 'casita-farms' });
  });

  it('says so when copying is blocked', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    const w = await mountModal();
    await w.findAll('button').find(b => b.text().includes('Copy link'))!.trigger('click');
    await flushPromises();
    expect(w.text()).toContain("Couldn't copy");
    expect(trackEvent).not.toHaveBeenCalled();
  });
});

describe('FarmFlyerView', () => {
  it('shows the farm, up to six different tags and its QR code', async () => {
    const w = await mountAt(FarmFlyerView, '/directory/casita-farms/flyer');
    expect(w.find('h1').text()).toBe('Casita Farms');
    expect(w.text()).toContain('Torrington, CT');
    expect(w.findComponent(FarmQrCode).props('url')).toBe(`${LINK}?utm_source=flyer&utm_medium=qr`);
    expect(w.find('.flyer-link').text()).toBe(LINK.replace('https://', ''));
    expect(w.findAll('.flyer-tags span').map(t => t.text())).toEqual(['Silkies', 'Eggs', 'c', 'd', 'e', 'f']);
    expect(w.find('svg').attributes('aria-label')).toBe(`QR code for ${LINK}`);
  });

  it('shows the Selling text only when there are no tags', async () => {
    const selling = 'Silkies and hatching eggs';
    const flyer = (extra: object) =>
      mountAt(FarmFlyerView, '/directory/casita-farms/flyer', {}, { ...farm, selling, ...extra });

    expect((await flyer({})).text()).not.toContain(selling);
    expect((await flyer({ tags: [] })).find('.flyer-selling').text()).toBe(selling);
    expect((await flyer({ tags: [], selling: '' })).find('.flyer-selling').exists()).toBe(false);
  });

  it('prints', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    const w = await mountAt(FarmFlyerView, '/directory/casita-farms/flyer');
    await w.findAll('button').find(b => b.text() === 'Print')!.trigger('click');
    expect(print).toHaveBeenCalledOnce();
  });

  it('handles a farm that does not exist', async () => {
    const w = await mountAt(FarmFlyerView, '/directory/nope/flyer');
    expect(w.text()).toContain('Member Not Found');
  });
});
