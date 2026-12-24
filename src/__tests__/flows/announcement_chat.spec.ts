/**
 * Unit tests for functions/src/announcementHelpers.ts, using a mocked Firestore,
 * plus reopening a thread that an announcement started.
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { isRepeatRecipient, postAnnouncementToSupportThread } from '../../../functions/src/announcementHelpers';
import { maybeReopenSupportThread } from '../../../functions/src/threadHelpers';

const tx = { get: vi.fn(), set: vi.fn(), update: vi.fn() };
const messageRef = { kind: 'message' };
const threadRef = { kind: 'thread', collection: () => ({ doc: () => messageRef }) };
const threadDoc = vi.fn((_id: string) => threadRef);
const db = {
  collection: () => ({ doc: threadDoc }),
  runTransaction: (fn: any) => fn(tx),
};

const params = {
  recipientUid: 'owner-1',
  recipientName: 'Jane Doe',
  adminUid: 'admin-1',
  adminName: 'Zoe Admin',
  text: 'We added **tags** to farm pages so buyers can find you more easily.',
  emailed: true,
};

const written = (ref: object) => tx.set.mock.calls.find(([r]) => r === ref)?.[1];

describe('postAnnouncementToSupportThread', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a closed, admin-started support thread with the message unread', async () => {
    tx.get.mockResolvedValue({ exists: false });
    await postAnnouncementToSupportThread(db, params);

    expect(threadDoc).toHaveBeenCalledWith('support_owner-1');
    expect(written(threadRef)).toMatchObject({
      type: 'support',
      status: 'closed',
      startedByAdmin: true,
      participants: ['owner-1', 'admin'],
      userUid: 'owner-1',
      userName: 'Jane Doe',
      unreadCount: { 'owner-1': 1 },
    });
    expect(written(messageRef)).toMatchObject({
      senderUid: 'admin-1',
      senderName: 'Zoe Admin',
      text: params.text,
      read: false,
    });
  });

  it('adds to an existing thread without changing its status', async () => {
    tx.get.mockResolvedValue({ exists: true });
    await postAnnouncementToSupportThread(db, params);

    const update = tx.update.mock.calls[0]![1];
    expect(update['unreadCount.owner-1']).toMatchObject({ operand: 1 });
    expect(update).not.toHaveProperty('status');
    expect(update).not.toHaveProperty('startedByAdmin');
    expect(written(threadRef)).toBeUndefined();
    expect(written(messageRef)).toBeDefined();
  });

  it('stamps lastNotifiedAt with the same time as updatedAt when emailed, so the unread sweep skips it', async () => {
    tx.get.mockResolvedValue({ exists: false });
    await postAnnouncementToSupportThread(db, params);
    const created = written(threadRef);
    expect(created.lastNotifiedAt['owner-1']).toBe(created.updatedAt);

    tx.get.mockResolvedValue({ exists: true });
    await postAnnouncementToSupportThread(db, params);
    const update = tx.update.mock.calls[0]![1];
    expect(update['lastNotifiedAt.owner-1']).toBe(update.updatedAt);
  });

  it('leaves lastNotifiedAt alone when the email failed, so the unread sweep still nudges', async () => {
    tx.get.mockResolvedValue({ exists: false });
    await postAnnouncementToSupportThread(db, { ...params, emailed: false });
    expect(written(threadRef)).not.toHaveProperty('lastNotifiedAt');

    tx.get.mockResolvedValue({ exists: true });
    await postAnnouncementToSupportThread(db, { ...params, emailed: false });
    expect(tx.update.mock.calls[0]![1]).not.toHaveProperty('lastNotifiedAt.owner-1');
  });
});

describe('isRepeatRecipient', () => {
  it('catches the same person by account or by email', () => {
    const seen = new Set<string>();
    expect(isRepeatRecipient(seen, 'u1', 'a@example.com')).toBe(false);
    expect(isRepeatRecipient(seen, 'u1', 'other@example.com')).toBe(true);
    expect(isRepeatRecipient(seen, undefined, ' A@Example.com ')).toBe(true);
    expect(isRepeatRecipient(seen, 'u2', 'b@example.com')).toBe(false);
  });

  it('never treats two people with no account or email as the same person', () => {
    const seen = new Set<string>();
    expect(isRepeatRecipient(seen, undefined, undefined)).toBe(false);
    expect(isRepeatRecipient(seen, undefined, undefined)).toBe(false);
  });
});

describe('replying to an announcement', () => {
  it('opens the thread as an ordinary ticket', async () => {
    const update = vi.fn();
    const thread = { type: 'support', status: 'closed', userUid: 'owner-1', startedByAdmin: true };
    const replyDb = { collection: () => ({ doc: () => ({ get: async () => ({ data: () => thread }), update }) }) };

    expect(await maybeReopenSupportThread(replyDb, 'support_owner-1', 'owner-1')).toBe(true);
    expect(update).toHaveBeenCalledWith({ status: 'open', startedByAdmin: false });
  });
});
