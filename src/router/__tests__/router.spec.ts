import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createStore } from 'vuex';

const { trackEvent, verifyLocalEmail } = vi.hoisted(() => ({ trackEvent: vi.fn(), verifyLocalEmail: vi.fn() }));
vi.mock('../../firebase', () => ({ trackEvent, db: {}, auth: {}, storage: {}, functions: {} }));
vi.mock('../../views/HomeView.vue', () => ({ default: { template: '<div>Home</div>' } }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => verifyLocalEmail }));

import router from '../index';

const App = { template: '<router-view :key="$route.path" />' };
const store = createStore({ getters: { isLoggedIn: () => false } });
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

describe('a page that fails to download', () => {
  afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

  it('reloads once per page', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, assign });
    const fail = (path: string) => {
      router.addRoute({ path, component: () => Promise.reject(new Error('Failed to fetch dynamically imported module')) });
      return router.push(`${path}?a=b`).catch(() => {});
    };
    await fail('/broken');
    await fail('/broken');
    await fail('/broken-too');
    expect(assign.mock.calls).toEqual([['/broken?a=b'], ['/broken-too?a=b']]);
  });
});
