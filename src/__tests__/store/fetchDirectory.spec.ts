import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { getRedirectResult, onAuthStateChanged } from 'firebase/auth';
import { onSnapshot } from 'firebase/firestore';

vi.mock('firebase/auth', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRedirectResult: vi.fn(() => Promise.resolve(null)),
  onAuthStateChanged: vi.fn(),
}));

vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  collection: vi.fn(),
  query: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  onSnapshot: vi.fn(),
}));

const farm = {
  id: 'happy-hens',
  data: () => ({
    profile: { businessName: 'Happy Hens', town: 'Storrs' },
    offerings: { description: '', searchTags: [] },
    media: { logoUrl: null, galleryUrls: [] },
    account: { status: 'published' },
  }),
};

describe('fetchDirectory', () => {
  let store: typeof import('../../store').default;
  let next: (snapshot: unknown) => void;
  let error: (err: Error) => void;
  const stop = vi.fn();

  const fromServer = (docs: unknown[]) => next({ docs, metadata: { fromCache: false } });
  const fromCache = () => next({ docs: [], metadata: { fromCache: true } });

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(onSnapshot).mockImplementation(((_q: unknown, _options: unknown, onNext: typeof next, onError: typeof error) => {
      next = onNext;
      error = onError;
      return stop;
    }) as never);
    vi.resetModules();
    store = (await import('../../store')).default;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shares one request between callers', async () => {
    const both = Promise.all([store.dispatch('fetchDirectory'), store.dispatch('fetchDirectory')]);
    fromServer([farm]);
    await both;
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(store.getters.directoryStatus).toBe('ready');
  });

  it('can be fetched again once a request has finished', async () => {
    const request = store.dispatch('fetchDirectory');
    fromServer([farm]);
    await request;
    store.dispatch('fetchDirectory');
    expect(onSnapshot).toHaveBeenCalledTimes(2);
  });

  it('does not take the empty list from a dropped connection as an answer', async () => {
    const request = store.dispatch('fetchDirectory');
    fromCache();
    expect(store.getters.directoryStatus).toBe('loading');
    expect(stop).not.toHaveBeenCalled();

    fromServer([farm]);
    await request;
    expect(store.getters.allBreeders).toHaveLength(1);
  });

  it('reports a slow load, and tries again when asked', async () => {
    const request = store.dispatch('fetchDirectory');
    await vi.advanceTimersByTimeAsync(10_000);
    await request; // must settle, because initAuth waits for it
    expect(store.getters.directoryStatus).toBe('failed');

    const retry = store.dispatch('fetchDirectory');
    expect(store.getters.directoryStatus).toBe('loading');
    fromServer([farm]);
    await retry;
    expect(store.getters.directoryStatus).toBe('ready');
  });

  it('reports a refused read right away', async () => {
    const request = store.dispatch('fetchDirectory');
    error(new Error('Missing or insufficient permissions.'));
    await request;
    expect(store.getters.directoryStatus).toBe('failed');
  });

  it('counts an empty directory from the server as loaded', async () => {
    const request = store.dispatch('fetchDirectory');
    fromServer([]);
    await request;
    expect(store.getters.directoryStatus).toBe('ready');
  });

  it('does not download the directory again at startup when the page already has it', async () => {
    vi.mocked(getRedirectResult).mockResolvedValue(null);
    vi.mocked(onAuthStateChanged).mockImplementation(((_auth: unknown, callback: (user: null) => void) => {
      callback(null);
      return () => {};
    }) as never);
    const request = store.dispatch('fetchDirectory');
    fromServer([farm]);
    await request;
    await store.dispatch('initAuth');
    expect(onSnapshot).toHaveBeenCalledTimes(1);
    expect(store.getters.authReady).toBe(true);
  });

  it('shows Try Again instead of the spinner after a failure', async () => {
    const DirectoryLoading = (await import('../../components/DirectoryLoading.vue')).default;
    const wrapper = mount(DirectoryLoading, { global: { plugins: [store] } });
    expect(wrapper.find('.spinner-border').exists()).toBe(true);

    error(new Error('refused')); // it asks for the directory itself
    await vi.advanceTimersByTimeAsync(0);
    expect(wrapper.find('.spinner-border').exists()).toBe(false);
    expect(wrapper.text()).toContain('Try Again');
  });
});
