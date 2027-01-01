import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import store from '../../store';
import router from '../../router';
import { auth } from '../../firebase';
import { getRedirectResult, onAuthStateChanged, signOut } from 'firebase/auth';
import { setDoc } from 'firebase/firestore';

// Mock firebase/auth
vi.mock('firebase/auth', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    getRedirectResult: vi.fn(),
    onAuthStateChanged: vi.fn(),
    signOut: vi.fn(() => Promise.resolve()),
  };
});

// Mock firestore to avoid actual network calls
vi.mock('firebase/firestore', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    onSnapshot: vi.fn((_q: any, _opts: any, next: any) => {
      setTimeout(() => next({ docs: [], exists: () => false, metadata: { fromCache: false } }));
      return () => {};
    }),
    setDoc: vi.fn(() => Promise.resolve()),
    doc: vi.fn(),
    collection: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    serverTimestamp: vi.fn(),
  };
});

describe('initAuth Integration Test', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.clearAllMocks();
    // @ts-ignore
    delete window.location;
    (window as any).location = { ...originalLocation, href: 'http://localhost/' };
    
    // Reset store state
    store.commit('SET_USER', null);
    store.commit('SET_USER_DATA', null);
    store.commit('SET_AUTH_READY', false);
  });

  afterEach(() => {
    (window as any).location = originalLocation;
  });

  it('settles auth state correctly when redirect is detected', async () => {
    // 1. Simulate a redirect URL
    const redirectUrl = 'http://localhost/?__firebase_request_key=123';
    // @ts-ignore
    window.location.href = redirectUrl;

    const mockUser = {
      uid: 'test-uid',
      displayName: 'Test User',
      email: 'test@example.com',
      photoURL: 'http://example.com/photo.jpg',
      providerData: [{ providerId: 'facebook.com', uid: 'fb-123' }]
    };

    // 2. Mock getRedirectResult to return a user (eventually)
    (getRedirectResult as any).mockResolvedValueOnce({ user: mockUser });

    // 3. Mock onAuthStateChanged to simulate the session settling
    // It should fire with the user AFTER the redirect logic has started
    (onAuthStateChanged as any).mockImplementation((_auth: any, callback: any) => {
      // Simulate the SDK firing the state change
      setTimeout(() => callback(mockUser), 50);
      return () => {}; // Unsubscribe
    });

    // 4. Dispatch initAuth
    const initPromise = store.dispatch('initAuth');

    // Initially should not be ready
    expect(store.state.authReady).toBe(false);

    await initPromise;

    // 5. Verify results
    expect(store.state.user).toEqual(mockUser);
    expect(store.state.authReady).toBe(true);
    expect(getRedirectResult).toHaveBeenCalledWith(auth);
    console.log('✅ initAuth settled correctly with redirect params');
  });

  it('finishes signing in when the connection drops and the user cannot be saved', async () => {
    const user = { uid: 'test-uid' };
    vi.mocked(setDoc).mockReturnValueOnce(new Promise(() => {})); // what Firestore does offline
    (getRedirectResult as any).mockResolvedValueOnce({ user });
    (onAuthStateChanged as any).mockImplementation((_auth: any, callback: any) => {
      setTimeout(() => callback(user));
      return () => {};
    });
    await store.dispatch('initAuth');
    expect(store.state.authReady).toBe(true);
  });

  it('leaves a farm owner on the home page', async () => {
    const user = { uid: 'owner' };
    const push = vi.spyOn(router, 'push');
    store.commit('SET_BREEDERS', [{ id: 'hilltop-hens', ownerUid: 'owner', status: 'published' }]);
    store.commit('SET_LAST_FETCH', Date.now()); // so initAuth keeps the listing above
    (getRedirectResult as any).mockResolvedValueOnce({ user });
    (onAuthStateChanged as any).mockImplementation((_auth: any, callback: any) => {
      setTimeout(() => callback(user));
      return () => {};
    });

    await store.dispatch('initAuth');

    expect(store.getters.myBreeders).toHaveLength(1);
    expect(push).not.toHaveBeenCalled();

    push.mockRestore();
    store.commit('SET_BREEDERS', []);
    store.commit('SET_LAST_FETCH', 0);
  });

  it('settles auth state correctly when NO redirect is detected (cold start)', async () => {
    // 1. Normal URL
    // @ts-ignore
    window.location.href = 'http://localhost/';

    (getRedirectResult as any).mockResolvedValueOnce(null);

    (onAuthStateChanged as any).mockImplementation((_auth: any, callback: any) => {
      // No session
      setTimeout(() => callback(null), 50);
      return () => {};
    });

    await store.dispatch('initAuth');

    expect(store.state.user).toBeNull();
    expect(store.state.authReady).toBe(true);
    console.log('✅ initAuth settled correctly for anonymous cold start');
  });

  it('cleans up stale redirect state when sessionStorage flag is set but getRedirectResult returns no user', async () => {
    // Disable emulator mode so the stale-redirect detection runs
    vi.stubEnv('VITE_APP_USE_EMULATOR', 'false');

    const pendingKey = `firebase:pendingRedirect:${import.meta.env.VITE_FIREBASE_API_KEY}:[DEFAULT]`;
    sessionStorage.setItem(pendingKey, 'true');

    (getRedirectResult as any).mockResolvedValueOnce(null);

    (onAuthStateChanged as any).mockImplementation((_auth: any, callback: any) => {
      setTimeout(() => callback(null), 50);
      return () => {};
    });

    store.commit('CLEAR_TOASTS');
    await store.dispatch('initAuth');

    expect(signOut).toHaveBeenCalledWith(auth);
    expect(store.state.user).toBeNull();
    expect(store.state.authReady).toBe(true);
    expect(store.state.toasts.some(t => t.variant === 'danger')).toBe(true);
    console.log('✅ initAuth cleaned up stale redirect state and showed warning toast');

    sessionStorage.removeItem(pendingKey);
    vi.unstubAllEnvs();
  });
});
