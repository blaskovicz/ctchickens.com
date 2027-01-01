import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createStore } from 'vuex';

const { batchSet, setDoc, state } = vi.hoisted(() => ({
  batchSet: vi.fn(), setDoc: vi.fn(), state: { live: true }
}));
const farm = {
  profile: { businessName: 'Pond Place', memberType: 'farm', town: 'Wilton', contactEmail: 'a@b.test', website: '' },
  offerings: { description: 'Ducks', searchTags: ['Duck'] },
  media: { logoUrl: null, galleryUrls: [] }
};

vi.mock('../../firebase', () => ({ db: {}, storage: {}, trackEvent: vi.fn() }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { slug: 'pond-place' } }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() })
}));
vi.mock('../../firestoreReads', async (original) => ({
  ...(await original<typeof import('../../firestoreReads')>()),
  readOnce: async (ref?: { collection: string }) => ref ? {
    exists: () => (ref.collection === 'directory_members') === state.live,
    data: () => ref.collection === 'directory_members'
      ? { ...structuredClone(farm), account: { ownerUid: null, status: 'published', isVerified: false, foundingMember: 4, updatedAt: 'then' } }
      : { ...structuredClone(farm), draft_owner_uid: 'u1', updatedAt: 'then' }
  } : { docs: [] },
}));
vi.mock('firebase/firestore', async (original) => ({
  ...(await original<typeof import('firebase/firestore')>()),
  doc: (_db: unknown, collection: string) => ({ collection }),
  collection: vi.fn(), query: vi.fn(), where: vi.fn(), orderBy: vi.fn(), limit: vi.fn(),
  writeBatch: () => ({ set: batchSet, delete: vi.fn(), commit: async () => {} }),
  setDoc,
  serverTimestamp: () => 'now'
}));

import BreederEditView from '../BreederEditView.vue';

const publish = async (foundingMember?: number) => {
  const store = createStore({
    getters: { isAdmin: () => true, currentUser: () => ({ uid: 'admin' }), allBreeders: () => [{ name: 'A' }] },
    mutations: { REMOVE_DRAFT: () => {} },
    actions: { fetchBreeder: () => {} }
  });
  const imageEditor = { template: '<div />', methods: { flushUploads: async () => {}, commitDeletes: async () => {} } };
  const wrapper = mount(BreederEditView, {
    global: { plugins: [store], stubs: { ProfileImageEditor: imageEditor, RouterLink: true } }
  });
  await flushPromises();
  if (foundingMember) (wrapper.vm as any).adminFields.foundingMember = foundingMember;
  await (wrapper.vm as any).handleSave();
  return batchSet.mock.calls[0]![1].account;
};

describe('BreederEditView publishing', () => {
  beforeEach(() => { batchSet.mockClear(); setDoc.mockClear(); });

  it("sends no account fields this tab didn't change, so an old tab can't undo them", async () => {
    state.live = true;
    expect(await publish()).toEqual({ status: 'published', updatedAt: 'now' });
    expect(setDoc.mock.calls[0]![1].draft_meta).not.toHaveProperty('first_publish');
  });

  it('sends a founder number that was changed here', async () => {
    state.live = true;
    expect(await publish(12)).toEqual({ foundingMember: 12, status: 'published', updatedAt: 'now' });
  });

  it('creates a new listing with its owner, unverified', async () => {
    state.live = false;
    expect(await publish()).toEqual({ ownerUid: 'u1', isVerified: false, foundingMember: null, status: 'published', updatedAt: 'now' });
    expect(setDoc.mock.calls[0]![1].draft_meta.first_publish).toBe(true);
  });
});
