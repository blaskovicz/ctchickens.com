import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createStore } from 'vuex';

const { trackEvent, verifyLocalEmail } = vi.hoisted(() => ({ trackEvent: vi.fn(), verifyLocalEmail: vi.fn() }));
vi.mock('../../firebase', () => ({ trackEvent, db: {}, auth: {}, storage: {}, functions: {} }));
vi.mock('../../views/HomeView.vue', () => ({ default: { template: '<div>Home</div>' } }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => verifyLocalEmail }));

import router from '../index';

const App = { template: '<router-view :key="$route.path" />' };
const store = createStore({ getters: { isLoggedIn: () => false } });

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
  ])('reads the details from %s, and keeps them out of the address and tracking', async (_, address) => {
    const w = mount(App, { global: { plugins: [router, store] } });
    await router.push(address);
    await flushPromises();
    expect(verifyLocalEmail).toHaveBeenCalledExactlyOnceWith({ uid: 'u1', email: 'jo+test@example.com', ts: '5', token: 'secret' });
    expect(w.text()).toContain('Email verified!');
    expect(router.currentRoute.value.fullPath).toBe('/verify-email');
    expect(window.location.href).not.toMatch(/secret|example\.com/);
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
