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
vi.mock('../../firestoreReads', async (original) => ({
  ...(await original<typeof import('../../firestoreReads')>()),
  readOnce: async (name: string) => ({ docs: docs[name]!.map(d => ({ id: d.id, data: () => d })) }),
}));
vi.mock('firebase/firestore', () => ({
  collection: (_db: any, name: string) => name,
}));

async function mountView() {
  const store = createStore({ getters: { isAdmin: () => true } });
  const wrapper = mount(AdminEmailView, { global: { plugins: [store], stubs: { teleport: true } } });
  await flushPromises();
  return wrapper;
}
type Wrapper = Awaited<ReturnType<typeof mountView>>;

const button = (w: Wrapper, text: string) => w.findAll('button').find(b => b.text().includes(text))!;
const chatBox = (w: Wrapper) =>
  w.findAll('.form-check').find(c => c.text().includes('Also post to their site chat'))?.find('input');

// The dialog opens on the next animation frame and ignores clicks until then.
async function openConfirm(w: Wrapper) {
  await button(w, 'Send to').trigger('click');
  await vi.waitFor(() => expect(w.find('.modal').attributes('style')).toContain('display: block'));
}

async function confirmSend(w: Wrapper) {
  await openConfirm(w);
  await w.find('.modal-footer .btn-primary').trigger('click');
  await flushPromises();
}

const checkbox = (w: Wrapper, text: string) =>
  w.findAll('.form-check').find(c => c.text().includes(text))!.find('input');

async function composeAnnouncement(w: Wrapper) {
  await checkbox(w, 'Verified farms').setValue(true);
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
    await checkbox(w, 'Verified farms (2)').setValue(true);
    expect(w.text()).toContain('2 selected');
  });

  it('sends one announcement to both email and chat', async () => {
    const w = await mountView();
    await composeAnnouncement(w);
    await w.find('textarea').setValue('Hello **farmers**');
    await chatBox(w)!.setValue(true);
    expect(w.text()).toContain('1 selected farm has no owner account');

    await confirmSend(w);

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
    await confirmSend(w);
    expect(send.mock.calls[0]![0]).not.toHaveProperty('alsoChat');
  });

  it('asks before sending, and sends nothing if cancelled', async () => {
    const w = await mountView();
    await composeAnnouncement(w);
    await w.find('textarea').setValue('Hello');
    await chatBox(w)!.setValue(true);
    await openConfirm(w);
    const dialog = w.find('.modal');
    expect(dialog.text()).toContain('to 2 recipients');
    expect(dialog.text()).toContain('Tags are here');
    expect(dialog.text()).toContain('email and site chat');

    await dialog.find('.modal-footer .btn-secondary').trigger('click');
    await flushPromises();
    expect(send).not.toHaveBeenCalled();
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
    await confirmSend(w);
    expect(send.mock.calls[0]![0]).not.toHaveProperty('alsoChat');
  });
});

describe('AdminEmailView — recipient search', () => {
  const rows = (w: Wrapper) => w.findAll('.recipient-row');
  const chips = (w: Wrapper) => w.findAll('.selected-chip').map(c => c.text());
  const searchFor = (w: Wrapper, text: string) => w.find('input[type="search"]').setValue(text);

  it('matches names and emails, ignoring case', async () => {
    const w = await mountView();
    expect(rows(w)).toHaveLength(4);
    await searchFor(w, ' plain ');
    expect(rows(w).map(r => r.text())).toEqual([expect.stringContaining('Plain Farm')]);
    // The user, and the farm that user owns
    await searchFor(w, 'JANE@');
    expect(rows(w)).toHaveLength(2);
    await searchFor(w, 'zzz');
    expect(w.text()).toContain('No matches.');
  });

  it('selects only the matches and keeps earlier picks', async () => {
    const w = await mountView();
    await searchFor(w, 'plain');
    await rows(w)[0]!.trigger('click');
    await searchFor(w, 'no owner');
    await checkbox(w, 'Select all (1)').setValue(true);
    expect(chips(w)).toEqual(['No Owner Farm', 'Plain Farm']);
  });

  it('adds and removes the verified farms without touching other picks', async () => {
    const w = await mountView();
    await searchFor(w, 'plain');
    await rows(w)[0]!.trigger('click');
    const verified = checkbox(w, 'Verified farms');
    await verified.setValue(true);
    expect(chips(w)).toEqual(['Verified Farm', 'No Owner Farm', 'Plain Farm']);
    expect((verified.element as HTMLInputElement).checked).toBe(true);
    await verified.setValue(false);
    expect(chips(w)).toEqual(['Plain Farm']);
  });

  it('lists who is selected, and removes them from there', async () => {
    const w = await mountView();
    expect(w.text()).not.toContain('Sending to');
    await rows(w)[0]!.trigger('click');
    await searchFor(w, 'plain');
    await rows(w)[0]!.trigger('click');
    expect(w.text()).toContain('Sending to (2)');
    expect(chips(w)).toEqual(['Jane Doe', 'Plain Farm']);

    await w.find('[aria-label="Remove Jane Doe"]').trigger('click');
    expect(chips(w)).toEqual(['Plain Farm']);
    await button(w, 'Clear all').trigger('click');
    expect(chips(w)).toEqual([]);
    expect(button(w, 'Send to').attributes('disabled')).toBeDefined();
  });
});
