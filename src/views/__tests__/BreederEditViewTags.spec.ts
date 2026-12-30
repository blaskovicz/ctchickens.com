import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createStore } from 'vuex';

const { setDoc } = vi.hoisted(() => ({ setDoc: vi.fn() }));

vi.mock('../../firebase', () => ({ db: {}, storage: {}, trackEvent: vi.fn() }));
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { slug: 'pond-place' } }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() })
}));
vi.mock('../../firestoreReads', async (original) => ({
  ...(await original<typeof import('../../firestoreReads')>()),
  readOnce: async (ref: { collection: string }) => ({
    exists: () => ref.collection === 'directory_members',
    data: () => ({
      profile: { businessName: 'Pond Place', memberType: 'farm', town: 'Wilton', contactEmail: 'a@b.test', website: '' },
      offerings: { description: 'Ducks', searchTags: ['Duck'] },
      media: { logoUrl: null, galleryUrls: [] },
      account: { ownerUid: 'u1', status: 'published' }
    })
  }),
}));
vi.mock('firebase/firestore', async (original) => ({
  ...(await original<typeof import('firebase/firestore')>()),
  doc: (_db: unknown, collection: string) => ({ collection }),
  setDoc,
  serverTimestamp: () => 'now'
}));

import BreederEditView from '../BreederEditView.vue';

const imageEditorStub = { template: '<div />', methods: { flushUploads: async () => {} } };

const mountEditor = async () => {
  const store = createStore({
    getters: {
      isAdmin: () => false,
      currentUser: () => ({ uid: 'u1' }),
      allBreeders: () => [{ name: 'A', tags: ['Duck', 'Feed', 'Feeders'] }]
    }
  });
  const wrapper = mount(BreederEditView, { global: { plugins: [store], stubs: { ProfileImageEditor: imageEditorStub } } });
  await flushPromises();
  return wrapper;
};

const savedTags = () => setDoc.mock.calls[0]![1].offerings.searchTags;

describe('BreederEditView tags', () => {
  beforeEach(() => setDoc.mockClear());

  it('suggests tags other members use, minus ones already added', async () => {
    const wrapper = await mountEditor();
    const chips = () => wrapper.findAll('.tag-suggestions button').map(b => b.text());
    expect(chips()).toEqual(['+ Feed', '+ Feeders']);
    await wrapper.find('.tag-suggestions button').trigger('click');
    expect(chips()).toEqual(['+ Feeders']);
  });

  it('accepts any new tag, ignores repeats and saves one left in the box', async () => {
    const wrapper = await mountEditor();
    const input = wrapper.find('#tag-input');
    await input.setValue('coop repair');
    await input.trigger('keydown.enter');
    await input.setValue('DUCK');
    await input.trigger('keydown.enter');
    await input.setValue('goats');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(savedTags()).toEqual(['Duck', 'coop repair', 'goats']);
  });
});
