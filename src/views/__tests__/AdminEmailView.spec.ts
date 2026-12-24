import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createStore } from 'vuex';
import AdminEmailView from '../AdminEmailView.vue';

const send = vi.fn();

vi.mock('../../firebase', () => ({ db: {}, functions: {} }));
vi.mock('firebase/functions', () => ({ httpsCallable: () => send }));

const docs: Record<string, any[]> = {
  users: [{ id: 'u1', displayName: 'Jane Doe', email: 'jane@example.com' }],
  directory_members: [
    { id: 'verified-farm', profile: { businessName: 'Verified Farm' }, account: { ownerUid: 'u1', isVerified: true } },
    { id: 'verified-unclaimed', profile: { businessName: 'No Owner Farm' }, account: { isVerified: true } },
    { id: 'plain-farm', profile: { businessName: 'Plain Farm' }, account: {} },
  ],
};
vi.mock('firebase/firestore', () => ({
  collection: (_db: any, name: string) => name,
  getDocs: async (name: string) => ({ docs: docs[name]!.map(d => ({ id: d.id, data: () => d })) }),
}));

async function mountView() {
  const store = createStore({ getters: { isAdmin: () => true } });
  const wrapper = mount(AdminEmailView, { global: { plugins: [store] } });
  await flushPromises();
  return wrapper;
}
type Wrapper = Awaited<ReturnType<typeof mountView>>;

const button = (w: Wrapper, text: string) => w.findAll('button').find(b => b.text().includes(text))!;
const chatBox = (w: Wrapper) =>
  w.findAll('.form-check').find(c => c.text().includes('Also post to their site chat'))?.find('input');

async function composeAnnouncement(w: Wrapper) {
  await button(w, 'Select verified').trigger('click');
  await w.find('select').setValue('announcement');
  await w.find('input[placeholder="Email subject line"]').setValue('Tags are here');
}

describe('AdminEmailView — announcements to chat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    send.mockResolvedValue({ data: { sent: 2, skipped: 0, chatted: 1 } });
  });

  it('selects exactly the verified farms', async () => {
    const w = await mountView();
    await button(w, 'Select verified (2)').trigger('click');
    expect(w.text()).toContain('2 selected');
  });

  it('sends one announcement to both email and chat', async () => {
    const w = await mountView();
    await composeAnnouncement(w);
    await w.find('textarea').setValue('Hello **farmers**');
    await chatBox(w)!.setValue(true);
    expect(w.text()).toContain('1 selected farm has no owner account');

    await button(w, 'Send to').trigger('click');
    await flushPromises();

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      recipients: [{ type: 'farm', slug: 'verified-farm' }, { type: 'farm', slug: 'verified-unclaimed' }],
      template: 'announcement',
      subject: 'Tags are here',
      customBodyHtml: expect.stringContaining('<strong>farmers</strong>'),
      alsoChat: true,
      customBodyText: 'Hello **farmers**',
    });
  });

  it('does not post to chat unless the box is ticked', async () => {
    const w = await mountView();
    await composeAnnouncement(w);
    await w.find('textarea').setValue('Hello');
    await button(w, 'Send to').trigger('click');
    await flushPromises();
    expect(send.mock.calls[0]![0]).not.toHaveProperty('alsoChat');
  });

  it('will not send an empty chat message', async () => {
    const w = await mountView();
    await composeAnnouncement(w);
    await chatBox(w)!.setValue(true);
    expect(button(w, 'Send to').attributes('disabled')).toBeDefined();
  });

  it('offers chat for announcements only, even if it was ticked before switching template', async () => {
    const w = await mountView();
    await composeAnnouncement(w);
    await w.find('textarea').setValue('Hello');
    await chatBox(w)!.setValue(true);
    await w.find('select').setValue('verification-nudge');
    expect(chatBox(w)).toBeUndefined();
    await button(w, 'Send to').trigger('click');
    await flushPromises();
    expect(send.mock.calls[0]![0]).not.toHaveProperty('alsoChat');
  });
});
