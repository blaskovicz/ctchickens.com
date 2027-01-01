import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createStore } from 'vuex';
import { readFileSync } from 'node:fs';

const { trackEvent, verifyLocalEmail } = vi.hoisted(() => ({ trackEvent: vi.fn(), verifyLocalEmail: vi.fn() }));
vi.mock('../../firebase', () => ({ trackEvent, db: {}, auth: {}, storage: {}, functions: {} }));
vi.mock('../../views/HomeView.vue', () => ({ default: { template: '<div>Home</div>' } }));
vi.mock('../../components/BreederClassifiedsPreview.vue', () => ({ default: { template: '<div />' } }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => verifyLocalEmail }));

import router from '../index';

const App = { template: '<router-view :key="$route.path" />' };
const farm = (id: string, name: string) => ({ id, name, location: '', selling: '', category: 'breeder', verified: false, reviews: [], contact_link: null, info_link: null });
const store = createStore({
  state: { breeders: [] as any[] },
  mutations: { SET_BREEDERS: (state, breeders) => { state.breeders = breeders; } },
  actions: { fetchDirectory: () => {} },
  getters: {
    isLoggedIn: () => false,
    isAdmin: () => false,
    currentUser: () => null,
    allBreeders: (state) => state.breeders,
    directoryStatus: (state) => (state.breeders.length > 0 ? 'ready' : 'loading'),
    featuredBreeder: () => null,
  },
});
const address = () => window.location.href.replace(window.location.origin, '');

/** Follows a link the way the browser does when only the part after the "#" changes. */
const followHashLink = async (url: string) => {
  window.history.pushState(null, '', url);
  window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  await flushPromises();
};

describe('verification links', () => {
  const link = 'uid=u1&email=jo%2Btest%40example.com&ts=5&token=secret';
  beforeEach(async () => {
    await router.push('/');
    vi.clearAllMocks();
    verifyLocalEmail.mockResolvedValue({});
  });

  it.each([
    ['a query', `/verify-email?${link}`],
    ['the "#"', `/verify-email#${link}`],
    ['an old link', `/#/verify-email?${link}`],
  ])('reads the details from %s, and keeps them out of the address and tracking', async (_, url) => {
    const w = mount(App, { global: { plugins: [router, store] } });
    await followHashLink(url);
    await flushPromises();
    expect(verifyLocalEmail).toHaveBeenCalledExactlyOnceWith({ uid: 'u1', email: 'jo+test@example.com', ts: '5', token: 'secret' });
    expect(w.text()).toContain('Email verified!');
    expect(router.currentRoute.value.fullPath).toBe('/verify-email');
    expect(address()).toBe('/verify-email');
    expect(trackEvent).toHaveBeenCalledExactlyOnceWith('page_view', { page_path: '/verify-email', page_title: 'verify-email' });
    w.unmount();
  });

  it('says so when the details are missing', async () => {
    const w = mount(App, { global: { plugins: [router, store] } });
    await router.push('/verify-email');
    await flushPromises();
    expect(w.text()).toContain('Verification failed');
    expect(verifyLocalEmail).not.toHaveBeenCalled();
    w.unmount();
  });
});

describe('old links followed while the site is open', () => {
  beforeEach(() => router.push('/directory?tag=Eggs'));

  it('opens the page and replaces the old address', async () => {
    const entries = window.history.length;
    await followHashLink('/?utm_source=flyer#/resources?a=b%26c#tips');
    expect(address()).toBe('/resources?utm_source=flyer&a=b%26c#tips');
    expect(router.currentRoute.value.name).toBe('resources');
    expect(window.history.length).toBe(entries + 1);
  });

  it('leaves anchors alone', async () => {
    await router.push('/resources#tips');
    expect(address()).toBe('/resources#tips');
  });

  it('never leads off the site', async () => {
    await followHashLink('/#//evil.example');
    expect(address()).toBe('/');
  });
});

describe('addresses', () => {
  it('sends /index.html home, and everything unknown to "not found"', async () => {
    await router.push('/index.html?a=b');
    expect(address()).toBe('/?a=b');
    for (const url of ['/nope', '/directory/a/b/c', '/classified/a/b']) {
      expect(router.resolve(url).name).toBe('not-found');
    }
    expect(router.resolve('/directory/casita-farms/').params.slug).toBe('casita-farms');
  });
});

describe('page titles', () => {
  const SITE = ' | CT Backyard Chickens';
  const farms = [farm('hilltop-hens', 'Hilltop Hens (Sam)'), farm('pond-place', 'Pond Place')];
  let app: ReturnType<typeof mount>;
  const open = async (url: string) => {
    await router.push(url);
    await flushPromises();
    return document.title;
  };

  beforeEach(async () => {
    store.commit('SET_BREEDERS', farms);
    await router.push('/');
    app = mount(App, { global: { plugins: [router, store] } });
  });
  afterEach(() => app.unmount());

  it('gives every page its own title', async () => {
    const pages = router.getRoutes().filter(r => r.name && r.name !== 'home');
    expect(pages.filter(r => !r.meta.title)).toEqual([]);
    expect(new Set(pages.map(r => r.meta.title)).size).toBe(pages.length);
    const html = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
    expect(html.title).toBe(await open('/'));
    expect(await open('/legal')).toBe(`Terms and Privacy${SITE}`);
    expect(await open('/nope')).toBe(`Page Not Found${SITE}`);
  });

  it('names the listing, without its owner', async () => {
    expect(await open('/directory/hilltop-hens')).toBe(`Hilltop Hens${SITE}`);
    expect(await open('/directory/pond-place')).toBe(`Pond Place${SITE}`);
    expect(await open('/directory/pond-place?utm_source=flyer#gallery')).toBe(`Pond Place${SITE}`);
    expect(await open('/directory/pond-place/flyer')).toBe(`Pond Place Flyer${SITE}`);
    expect(await open('/directory/nobody')).toBe(`Member Not Found${SITE}`);
    expect(await open('/legal')).toBe(`Terms and Privacy${SITE}`);
  });

  it('is general until the listing loads, and ignores one that loads too late', async () => {
    store.commit('SET_BREEDERS', []);
    expect(await open('/directory/pond-place')).toBe(`Directory Listing${SITE}`);
    store.commit('SET_BREEDERS', farms);
    await flushPromises();
    expect(document.title).toBe(`Pond Place${SITE}`);

    store.commit('SET_BREEDERS', []);
    await open('/directory/hilltop-hens');
    expect(await open('/legal')).toBe(`Terms and Privacy${SITE}`);
    store.commit('SET_BREEDERS', farms);
    await flushPromises();
    expect(document.title).toBe(`Terms and Privacy${SITE}`);
  });
});

describe('a page that fails to download', () => {
  afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

  const assign = vi.fn();
  const reload = vi.fn();
  let online = false;
  const Page = { template: '<div />' };
  const addPage = (path: string) => router.addRoute({
    path,
    component: () => online ? Promise.resolve(Page) : Promise.reject(new Error('Failed to fetch dynamically imported module')),
  });
  const visit = (address: string) => router.push(address).catch(() => {});
  const stubLocation = (href = window.location.href) =>
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, href, assign, reload });

  beforeEach(() => { vi.clearAllMocks(); online = false; });

  it('reloads once per page', async () => {
    stubLocation();
    addPage('/broken');
    addPage('/broken-too');
    await visit('/broken?a=b');
    await visit('/broken?a=b');
    await visit('/broken-too?a=b');
    expect(assign.mock.calls).toEqual([['/broken?a=b'], ['/broken-too?a=b']]);
    expect(reload).not.toHaveBeenCalled();
  });

  it('can reload again after the page has opened', async () => {
    stubLocation();
    const removePage = addPage('/flaky');
    await visit('/flaky');
    online = true;
    await visit('/flaky');
    expect(router.currentRoute.value.path).toBe('/flaky');
    await visit('/legal');
    online = false;
    removePage();
    addPage('/flaky'); // A later deploy: the page has to be downloaded again.
    await visit('/flaky');
    expect(assign.mock.calls).toEqual([['/flaky'], ['/flaky']]);
  });

  it('reloads an address with an anchor that is already open', async () => {
    stubLocation(`${window.location.origin}/anchored#part`);
    addPage('/anchored');
    await visit('/anchored#part');
    expect(reload).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  });
});

it('counts opening the Activity page as a view, but not changing its filters', async () => {
  await router.push('/legal');
  trackEvent.mockClear();
  await router.push('/admin/activity?show=ad-posted');
  await router.replace('/admin/activity?show=payment');
  expect(trackEvent).toHaveBeenCalledExactlyOnceWith('page_view', { page_path: '/admin/activity?show=ad-posted', page_title: 'admin-activity' });
});
