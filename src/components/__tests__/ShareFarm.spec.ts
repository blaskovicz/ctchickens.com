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
  const store = createStore({ getters: { allBreeders: () => [breeder], directoryStatus: () => 'ready' } });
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
    expect(w.text()).toContain('Shop local! Find me here:');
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

  it('shows the Selling text and the tags, or whichever the farm has', async () => {
    const selling = 'Silkies and hatching eggs';
    const flyer = async (extra: object) => {
      const w = await mountAt(FarmFlyerView, '/directory/casita-farms/flyer', {}, { ...farm, selling, ...extra });
      return [w.find('.flyer-selling').exists(), w.find('.flyer-tags').exists()];
    };

    expect(await flyer({})).toEqual([true, true]);
    expect(await flyer({ tags: [] })).toEqual([true, false]);
    expect(await flyer({ selling: '' })).toEqual([false, true]);
    expect(await flyer({ tags: [], selling: '' })).toEqual([false, false]);
  });

  it('prints a long Selling text in full, as markdown, in a compact layout', async () => {
    const breeds = `${'Ameraucanas, '.repeat(30)}Silkies`;
    const w = await mountAt(FarmFlyerView, '/directory/casita-farms/flyer', {}, { ...farm, tags: [], selling: `${breeds} *check your spam folder*` });
    expect(w.find('.flyer-selling').text()).toBe(`${breeds} check your spam folder`);
    expect(w.find('.flyer-selling em').text()).toBe('check your spam folder');
    expect(w.find('.flyer').classes()).toContain('flyer-compact');
  });

  it('marks verified farms only', async () => {
    const flyer = (verified: boolean) =>
      mountAt(FarmFlyerView, '/directory/casita-farms/flyer', {}, { ...farm, verified });
    expect((await flyer(true)).find('.flyer-town').text()).toContain('Verified');
    expect((await flyer(false)).find('.flyer-town').text()).not.toContain('Verified');
  });

  it('goes compact sooner when there are pictures to make room for', async () => {
    const extra = { tags: [], selling: 'Silkies, '.repeat(12) };
    const isCompact = async (more: object) =>
      (await mountAt(FarmFlyerView, '/directory/casita-farms/flyer', {}, { ...farm, ...extra, ...more }))
        .find('.flyer').classes().includes('flyer-compact');
    expect(await isCompact({})).toBe(false);
    expect(await isCompact({ images: ['/1.jpg'] })).toBe(true);
    expect(await isCompact({ images: ['/1.jpg'], selling: 'Silkies' })).toBe(false);
  });

  it('adds tear-off tabs only when asked', async () => {
    const w = await mountAt(FarmFlyerView, '/directory/casita-farms/flyer');
    expect(w.findAll('.flyer-tab')).toHaveLength(0);

    await w.find('input[type="checkbox"]').setValue(true);
    const tabs = w.findAll('.flyer-tab');
    expect(tabs).toHaveLength(8);
    expect(tabs[0]!.text()).toContain('Casita Farms');
    expect(tabs[0]!.text()).toContain('ctchickens.com');
    expect(tabs[0]!.findComponent(FarmQrCode).props('url')).toBe(`${LINK}?utm_source=flyer_tab&utm_medium=qr`);
  });

  it('puts the logo between two photos, and skips pictures that fail to load', async () => {
    const flyer = (extra: object) =>
      mountAt(FarmFlyerView, '/directory/casita-farms/flyer', {}, { ...farm, ...extra });
    const srcs = (w: any) => w.findAll('.flyer-pictures img').map((i: any) => i.attributes('src'));
    const images = ['/1.jpg', '/2.jpg', '/3.jpg', '/4.jpg'];

    const w = await flyer({ logo: '/logo.jpg', images });
    expect(srcs(w)).toEqual(['/1.jpg', '/logo.jpg', '/2.jpg']);
    await w.find('img[src="/1.jpg"]').trigger('error');
    expect(srcs(w)).toEqual(['/2.jpg', '/logo.jpg', '/3.jpg']);

    expect(srcs(await flyer({ logo: null, images }))).toEqual(['/1.jpg', '/2.jpg', '/3.jpg']);
    expect(srcs(await flyer({ logo: '/logo.jpg', images: [] }))).toEqual(['/logo.jpg']);
    expect((await flyer({ logo: null })).find('.flyer-pictures').exists()).toBe(false);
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
