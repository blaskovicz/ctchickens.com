// @vitest-environment node
/**
 * Renewal reminders against the real Firestore emulator, for what a fake can't show:
 * overlapping runs and the query. Uses its own project, so other tests don't interfere.
 * Skipped when the emulator isn't running.
 */
import { describe, it, expect, vi } from 'vitest';
// The functions package's own copy, so its FieldValue matches this Firestore.
import { initializeApp } from '../../../functions/node_modules/firebase-admin/lib/app';
import { getFirestore } from '../../../functions/node_modules/firebase-admin/lib/firestore';
import { sendMembershipReminders } from '../../../functions/src/membershipReminders';

let emulatorAvailable = false;
try {
  await fetch('http://127.0.0.1:8080/', { signal: AbortSignal.timeout(5000) });
  emulatorAvailable = true;
} catch {
  /* emulator not running */
}

describe.skipIf(!emulatorAvailable)('sendMembershipReminders on Firestore', () => {
  it('sends one reminder when two runs overlap, and skips farms with no due date', async () => {
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
    const db = getFirestore(initializeApp({ projectId: `demo-reminders-${Date.now()}` }, 'reminders'));
    const account = { ownerUid: 'ruth', status: 'published', isVerified: true };
    await db.doc('users/ruth').set({ displayName: 'Ruth', email: 'ruth@example.com' });
    await db.doc('users/zach').set({ displayName: 'Zach', isAdmin: true });
    await db.doc('directory_members/pond').set({ profile: { businessName: 'Pond' }, account });
    await db.doc('memberships/pond').set({ plan: 'standard', comp: false, paidThrough: '2027-01-17', log: [{ id: 'p1', type: 'payment', recordedBy: 'zach' }] });
    await db.doc('directory_members/undated').set({ profile: { businessName: 'Undated' }, account });
    await db.doc('memberships/undated').set({ plan: null, comp: false, paidThrough: null, log: [] });

    const email = vi.fn().mockResolvedValue(undefined);
    const now = new Date('2026-12-28T15:00:00Z');
    const runs = await Promise.all([1, 2].map(() => sendMembershipReminders(db as any, email, now)));

    expect(runs.reduce((n, r) => n + r.sent, 0)).toBe(1);
    expect(email).toHaveBeenCalledTimes(1);
    expect((await db.doc('memberships/pond').get()).data()!.reminders).toHaveLength(1);

    // Marked as notified at the same moment, so the unread sweep won't email again.
    const thread = await db.doc('inquiry_threads/support_ruth').get();
    expect(thread.data()!.lastNotifiedAt.ruth.toMillis()).toBe(thread.data()!.updatedAt.toMillis());
    expect((await thread.ref.collection('messages').get()).size).toBe(1);
  }, 30000);
});
