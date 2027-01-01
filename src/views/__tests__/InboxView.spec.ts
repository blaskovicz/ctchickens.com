import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { createStore } from 'vuex';
import { createRouter, createWebHistory } from 'vue-router';
import InboxView from '../InboxView.vue';

// ---------------------------------------------------------------------------
// Firebase mock — InboxView subscribes to the thread list and the active
// thread's messages via onSnapshot. The mock routes on the ref's `path` (set
// by the collection()/doc() stubs below) instead of reproducing real query
// semantics, and fires synchronously with whatever test data is in scope.
// ---------------------------------------------------------------------------
// Every test shares one router, so a page left mounted would react to the next test.
enableAutoUnmount(afterEach);

const mockUpdateDoc = vi.fn().mockResolvedValue(undefined);

const mockBatchUpdate = vi.fn();

let threadDocs: any[] = [];
let messageDocs: any[] = [];
let deliverMessages: (() => void) | null = null;
let holdMessages = false;

vi.mock('../../firebase', () => ({
  db: {},
  auth: { currentUser: { uid: 'admin-1' } },
  storage: {},
  functions: {},
  facebookProvider: {},
  trackEvent: vi.fn(),
  messaging: null,
  VAPID_KEY: 'test-vapid-key',
}));

vi.mock('../../composables/useNotifications', () => ({
  useNotifications: () => ({
    requestPermission: vi.fn(),
    sendTestNotification: vi.fn(),
    permissionState: { value: 'unsupported' },
    isPushSupported: false,
  }),
}));

vi.mock('../../composables/useSupport', () => ({
  useSupport: () => ({ contactSupport: vi.fn() }),
}));

vi.mock('../../firestoreReads', async (original) => ({
  ...(await original<typeof import('../../firestoreReads')>()),
  listen: vi.fn((ref: any, successCb: any) => {
    if (ref.path === 'inquiry_threads') {
      successCb({ docs: threadDocs.map(d => ({ id: d.id, data: () => d })) });
    } else {
      // Any thread's messages subcollection.
      deliverMessages = () => successCb({ docs: messageDocs.map(d => ({ id: d.id, data: () => d })) });
      if (!holdMessages) deliverMessages();
    }
    return vi.fn(); // unsubscribe
  }),
}));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: any, ...segments: string[]) => ({ path: segments.join('/') })),
  doc: vi.fn((_db: any, ...segments: string[]) => ({ path: segments.join('/') })),
  query: vi.fn((ref: any) => ref),
  where: vi.fn(() => ({})),
  orderBy: vi.fn(() => ({})),
  or: vi.fn(() => ({})),
  updateDoc: (ref: any, data: any) => mockUpdateDoc(ref, data),
  serverTimestamp: vi.fn(() => ({ _type: 'serverTimestamp' })),
  runTransaction: vi.fn(),
  writeBatch: vi.fn(() => ({ update: mockBatchUpdate, commit: vi.fn().mockResolvedValue(undefined) })),
}));

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/inbox/:threadId?', name: 'inbox', component: InboxView },
  ],
});

function createMockStore(opts: { isAdmin?: boolean } = {}) {
  return createStore({
    state: {
      user: { uid: 'admin-1', displayName: 'Admin' },
      lastFetch: null,
      breeders: [],
    },
    getters: {
      isAdmin: () => opts.isAdmin ?? true,
      ownedSlugs: () => [],
    },
    actions: {
      fetchDirectory: vi.fn(),
    },
  });
}

async function mountInbox(store: ReturnType<typeof createMockStore>, threadId: string) {
  await router.push(`/inbox/${threadId}`);
  await router.isReady();
  const wrapper = mount(InboxView, { global: { plugins: [store, router] } });
  await flushPromises();
  return wrapper;
}

const supportThread = {
  id: 'support_user-1',
  type: 'support',
  participants: ['user-1', 'admin'],
  userUid: 'user-1',
  userName: 'Jane Doe',
  breederSlug: 'support',
  breederName: 'Site Support',
  lastMessage: 'Need help',
  unreadCount: {},
};

const ts = (date: string) => ({ toDate: () => new Date(date) });

describe('InboxView — thread type/status visibility and admin close/reopen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    messageDocs = [];
  });

  it('shows a type badge and no Closed badge for an open support thread', async () => {
    threadDocs = [supportThread];
    const wrapper = await mountInbox(createMockStore(), 'support_user-1');

    expect(wrapper.text()).toContain('Support');
    expect(wrapper.text()).not.toContain('Closed');
  });

  it('shows a Closed badge in the thread list for a closed support thread', async () => {
    threadDocs = [{ ...supportThread, status: 'closed' }];
    const wrapper = await mountInbox(createMockStore(), 'support_user-1');

    expect(wrapper.text()).toContain('Closed');
  });

  it('does not label a thread closed when an announcement started it', async () => {
    threadDocs = [{ ...supportThread, status: 'closed', startedByAdmin: true }];
    const wrapper = await mountInbox(createMockStore({ isAdmin: false }), 'support_user-1');

    expect(wrapper.text()).toContain('Support');
    expect(wrapper.text()).not.toContain('Closed');
    expect(wrapper.text()).not.toContain('This ticket is closed');
  });

  it('shows a reopen-by-messaging banner in the conversation for a closed ticket, and not for an open one', async () => {
    threadDocs = [{ ...supportThread, status: 'closed' }];
    const closedWrapper = await mountInbox(createMockStore(), 'support_user-1');
    expect(closedWrapper.text()).toContain('This ticket is closed. Send a message below to reopen it.');

    threadDocs = [supportThread];
    const openWrapper = await mountInbox(createMockStore(), 'support_user-1');
    expect(openWrapper.text()).not.toContain('This ticket is closed');
  });

  it('admin sees a Close button on an open support thread, and clicking it writes status "closed"', async () => {
    threadDocs = [supportThread];
    const wrapper = await mountInbox(createMockStore({ isAdmin: true }), 'support_user-1');

    const closeButton = wrapper.findAll('button').find(b => b.text() === 'Close');
    expect(closeButton).toBeTruthy();

    await closeButton!.trigger('click');
    await flushPromises();

    expect(mockUpdateDoc).toHaveBeenCalledWith(
      { path: 'inquiry_threads/support_user-1' },
      { status: 'closed' }
    );
  });

  it('admin sees a Reopen button on a closed support thread, and clicking it writes status "open"', async () => {
    threadDocs = [{ ...supportThread, status: 'closed' }];
    const wrapper = await mountInbox(createMockStore({ isAdmin: true }), 'support_user-1');

    const reopenButton = wrapper.findAll('button').find(b => b.text() === 'Reopen');
    expect(reopenButton).toBeTruthy();

    await reopenButton!.trigger('click');
    await flushPromises();

    expect(mockUpdateDoc).toHaveBeenCalledWith(
      { path: 'inquiry_threads/support_user-1' },
      { status: 'open' }
    );
  });

  it('does not show a Close/Reopen button to non-admins', async () => {
    threadDocs = [supportThread];
    const wrapper = await mountInbox(createMockStore({ isAdmin: false }), 'support_user-1');

    const toggleButton = wrapper.findAll('button').find(b => b.text() === 'Close' || b.text() === 'Reopen');
    expect(toggleButton).toBeFalsy();
  });
});

describe('InboxView — date dividers in the message pane', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    threadDocs = [supportThread];
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-05T12:00:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows one date divider above a single day\'s worth of messages', async () => {
    messageDocs = [
      { id: 'm1', senderUid: 'user-1', text: 'Hi', createdAt: ts('2026-03-05T08:00:00'), read: true },
      { id: 'm2', senderUid: 'admin-1', text: 'Hello', createdAt: ts('2026-03-05T09:00:00'), read: true },
    ];
    const wrapper = await mountInbox(createMockStore(), 'support_user-1');

    expect(wrapper.findAll('.date-divider')).toHaveLength(1);
    expect(wrapper.find('.date-divider').text()).toBe('Today');
  });

  it('shows a divider per day when messages span multiple days', async () => {
    messageDocs = [
      { id: 'm1', senderUid: 'user-1', text: 'Yesterday message', createdAt: ts('2026-03-04T10:00:00'), read: true },
      { id: 'm2', senderUid: 'admin-1', text: 'Today message', createdAt: ts('2026-03-05T09:00:00'), read: true },
    ];
    const wrapper = await mountInbox(createMockStore(), 'support_user-1');

    const dividers = wrapper.findAll('.date-divider').map(d => d.text());
    expect(dividers).toEqual(['Yesterday', 'Today']);
  });

  it('does not render a divider for a message still awaiting its server timestamp', async () => {
    messageDocs = [
      { id: 'm1', senderUid: 'user-1', text: 'Synced', createdAt: ts('2026-03-05T08:00:00'), read: true },
      { id: 'm2', senderUid: 'admin-1', text: 'Just sent', createdAt: null, read: false },
    ];
    const wrapper = await mountInbox(createMockStore(), 'support_user-1');

    expect(wrapper.findAll('.date-divider')).toHaveLength(1);
  });
});

describe('InboxView — Sent/Read status', () => {
  const list = (wrapper: any) => wrapper.find('.thread-item').findAll('[data-testid="read-status"]').map((s: any) => s.text());
  const bubbles = (wrapper: any) => wrapper.findAll('.message-bubble [data-testid="read-status"]').map((s: any) => s.text());

  const at = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });
  const status = (lastSenderUid: string, lastMessageRead: boolean) =>
    ({ lastSenderUid, lastMessageRead, lastMessageAt: at(1000), updatedAt: at(1000) });

  beforeEach(() => {
    vi.clearAllMocks();
    messageDocs = [];
    holdMessages = false;
  });

  it.each([[false, 'Sent'], [true, 'J Read']])('shows the status of our latest message in the chat list (read: %s)', async (read, label) => {
    threadDocs = [{ ...supportThread, ...status('admin-1', read) }];
    expect(list(await mountInbox(createMockStore(), ''))).toEqual([label]);
  });

  it('shows no status in the list when the other person wrote last, or for chats without one saved', async () => {
    threadDocs = [{ ...supportThread, ...status('user-1', true) }];
    expect(list(await mountInbox(createMockStore(), ''))).toEqual([]);

    threadDocs = [supportThread];
    expect(list(await mountInbox(createMockStore(), ''))).toEqual([]);
  });

  it('works for a member too, not just admins', async () => {
    threadDocs = [{ ...supportThread, type: 'peer', userUid: 'admin-1', participants: ['admin-1', 'user-1'], ...status('admin-1', true) }];
    expect(list(await mountInbox(createMockStore({ isAdmin: false }), ''))).toEqual(['D Read']);
  });

  it('shows no status while the saved one is about an earlier message', async () => {
    threadDocs = [{ ...supportThread, ...status('admin-1', true), updatedAt: at(2000) }];
    expect(list(await mountInbox(createMockStore(), ''))).toEqual([]);

    // Our own message, before the server has set its date.
    threadDocs = [{ ...supportThread, ...status('admin-1', true), updatedAt: null }];
    expect(list(await mountInbox(createMockStore(), ''))).toEqual([]);
  });

  it('credits Site Support, not the farm, when a farm is unclaimed', async () => {
    threadDocs = [{ ...supportThread, ...status('admin-1', true), type: 'inquiry', userUid: 'admin-1', participants: ['admin-1', 'admin'], breederSlug: 'maple', breederName: 'Maple Farm' }];
    expect(list(await mountInbox(createMockStore({ isAdmin: false }), ''))).toEqual(['S Read']);
  });

  it('keeps the unread count until the messages have loaded', async () => {
    threadDocs = [supportThread];
    holdMessages = true;
    await mountInbox(createMockStore(), 'support_user-1');
    expect(mockUpdateDoc).not.toHaveBeenCalled();

    deliverMessages!();
    await flushPromises();
    expect(mockUpdateDoc).toHaveBeenCalledWith({ path: 'inquiry_threads/support_user-1' }, { 'unreadCount.admin-1': 0 });
  });

  it('labels each message from our side, including other admins, but not the member\'s', async () => {
    threadDocs = [supportThread];
    messageDocs = [
      { id: 'm1', senderUid: 'user-1', text: 'Hi', createdAt: null, read: true },
      { id: 'm2', senderUid: 'admin-1', text: 'Hello', createdAt: null, read: true },
      { id: 'm3', senderUid: 'admin-2', text: 'Me too', createdAt: null, read: false },
    ];
    expect(bubbles(await mountInbox(createMockStore(), 'support_user-1'))).toEqual(['Read', 'Sent']);
  });

  it('marks only the member\'s messages read when an admin opens a support chat', async () => {
    threadDocs = [supportThread];
    messageDocs = [
      { id: 'm1', senderUid: 'user-1', text: 'Hi', createdAt: null, read: false },
      { id: 'm2', senderUid: 'admin-2', text: 'Hello', createdAt: null, read: false },
    ];
    await mountInbox(createMockStore(), 'support_user-1');

    const marked = new Set(mockBatchUpdate.mock.calls.map(([ref]) => ref.path));
    expect([...marked]).toEqual(['inquiry_threads/support_user-1/messages/m1']);
  });
});
