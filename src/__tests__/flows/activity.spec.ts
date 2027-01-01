import { describe, it, expect, beforeEach } from 'vitest';
import { collection, collectionGroup, getDocs } from 'firebase/firestore';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth, db } from '../../firebase';
import { loadActivity, isValidRange, startOfDay } from '../../activity';
import { clearAuthEmulator, clearFirestoreEmulator, createTestUser, logout, seedTestBreeder } from '../test-helpers';

const PROJECT_ID = import.meta.env.VITE_FIREBASE_PROJECT_ID;

const toField = (v: any): object => {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toField) } };
  if (typeof v === 'object') return { mapValue: { fields: toFields(v) } };
  if (typeof v === 'number') return { integerValue: v };
  return typeof v === 'boolean' ? { booleanValue: v } : { stringValue: v };
};
const toFields = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toField(v)]));

/** Writes a document as the server would, past the rules. */
async function seed(path: string, data: object) {
  const res = await fetch(`http://127.0.0.1:8080/v1/projects/${PROJECT_ID}/databases/(default)/documents/${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ fields: toFields(data) }),
  });
  if (!res.ok) throw new Error(await res.text());
}

// The emulator sometimes answers with a garbled message, and the Firestore SDK then waits too long
// to reconnect. Signing in again, which beforeEach does, gets a fresh connection.
describe('the admin activity page', { retry: 2 }, () => {
  let dana: string;
  let marcus: string;

  beforeEach(async () => {
    await logout();
    await clearFirestoreEmulator();
    await clearAuthEmulator();
    dana = (await createTestUser('dana@example.com', 'Dana')).uid;
    marcus = (await createTestUser('marcus@example.com', 'Marcus')).uid;
    await createTestUser('admin@example.com', 'Admin', true);
    await seedTestBreeder('stone-ridge', { profile: { businessName: 'Stone Ridge' }, account: { ownerUid: marcus } });
  });

  const asAdmin = () => signInWithEmailAndPassword(auth, 'admin@example.com', 'password123');
  /** Reviewed two days after it was posted. */
  const review = (id: string, postedAt: string, status: string, snapshot: object = {}) => seed(`draft_classified_history/${id}`, {
    draft_meta: { status, archivedAt: new Date(Date.parse(postedAt) + 2 * 86400000), owner_uid: dana },
    snapshot: { created_at: new Date(postedAt), owner_uid: dana, display_name: 'Dana', title: id, category: 'for_sale', ...snapshot },
  });

  it('lists ads, farm changes and payments with who did them', async () => {
    await review('coop', '2026-06-10T16:00:00Z', 'approved', { image_url: 'https://x.test/a.jpg' });
    await review('phones', '2026-06-11T16:00:00Z', 'rejected');
    await seed('classifieds/eggs', { owner_uid: dana, display_name: 'Dana', title: 'Eggs', status: 'active', image_url: 'https://x.test/b.jpg', cloned_from: 'old', created_at: new Date('2026-06-16T16:00:00Z') });
    await seed('classifieds/coop', { owner_uid: dana, display_name: 'Dana', title: 'coop', status: 'active', created_at: new Date('2026-06-10T16:00:00Z') });
    await seed('classifieds/hay', { owner_uid: dana, display_name: 'Dana', title: 'Hay', status: 'active' });
    await seed('classifieds/hay/actions/a1', { action: 'renew', owner_uid: dana, created_at: new Date('2026-06-12T16:00:00Z') });
    await seed('classifieds/hay/actions/a2', { action: 'discard', owner_uid: dana, created_at: new Date('2026-06-13T16:00:00Z') });

    const farm = (id: string, meta: object, snapshot: object) => seed(`draft_profile_history/${id}`, {
      slug: 'stone-ridge',
      draft_meta: { status: 'published', updatedAt: new Date('2026-06-14T16:00:00Z'), archivedAt: new Date('2026-07-02T16:00:00Z'), ...meta },
      snapshot: { profile: { businessName: 'Stone Ridge' }, ...snapshot },
    });
    await farm('f1', { first_publish: true }, { draft_owner_uid: marcus, media: { logoUrl: null, galleryUrls: [] } });
    await farm('f2', {}, { draft_owner_uid: marcus, media: { logoUrl: null, galleryUrls: ['https://x.test/g.jpg'] } });
    await farm('f3', {}, { account: { ownerUid: marcus } }); // an admin edited the live page
    await farm('f4', { status: 'discarded' }, { draft_owner_uid: marcus });

    const payment = { type: 'payment', date: '2026-06-15', amountCents: 4900, method: 'venmo' };
    await seed('memberships/stone-ridge', { log: [{ ...payment, id: 'p1' }, { ...payment, id: 'p2', undoneAt: 'x' }] });

    await asAdmin();
    const { items } = await loadActivity('2026-06-01', '2026-06-30');
    const summary = items.map(i => [i.id, i.kind, i.day, i.person, i.subject, i.hasPhoto]).sort();
    expect(summary).toEqual([
      ['farm-f1', 'farm-published', '2026-06-14', 'Marcus', 'Stone Ridge', false],
      ['farm-f2', 'farm-updated', '2026-06-14', 'Marcus', 'Stone Ridge', true],
      ['farm-f3', 'farm-updated', '2026-06-14', 'Admin', 'Stone Ridge', false],
      ['payment-p1', 'payment', '2026-06-15', 'Marcus', 'Stone Ridge, $49', false],
      ['renew-a1', 'ad-renewed', '2026-06-12', 'Dana', 'Hay', false],
      ['repost-eggs', 'ad-reposted', '2026-06-16', 'Dana', 'Eggs', true],
      ['review-coop', 'ad-posted', '2026-06-10', 'Dana', 'coop', true],
      ['review-phones', 'ad-rejected', '2026-06-11', 'Dana', 'phones', false],
    ]);
    expect(items.find(i => i.id === 'farm-f3')!.personId).toBeNull();
  }, 30000);

  it('goes by the Connecticut day an ad was posted, even if it was approved the next month', async () => {
    await review('before', '2027-01-01T04:59:00Z', 'approved'); // 11:59pm Dec 31
    await review('first', '2027-01-01T05:00:00Z', 'approved');
    await review('last', '2027-02-01T04:59:00Z', 'approved'); // 11:59pm Jan 31
    await review('after', '2027-02-01T05:00:00Z', 'approved');
    await asAdmin();
    const { items } = await loadActivity('2027-01-01', '2027-01-31');
    expect(items.map(i => [i.subject, i.day]).sort()).toEqual([['first', '2027-01-01'], ['last', '2027-01-31']]);
  }, 30000);

  it('counts messages by day and side, without support chats or what was written', async () => {
    const day1 = new Date('2026-06-10T16:00:00Z');
    const day2 = new Date('2026-06-11T16:00:00Z');
    const thread = (id: string, data: object) => seed(`inquiry_threads/${id}`, { updatedAt: day2, ...data });
    const message = (threadId: string, id: string, senderUid: string, createdAt: Date) =>
      seed(`inquiry_threads/${threadId}/messages/${id}`, { senderUid, createdAt, text: 'private words' });

    await thread('inq', { type: 'inquiry', userUid: dana, userName: 'Dana', breederSlug: 'stone-ridge', breederName: 'Stone Ridge' });
    await message('inq', 'm1', dana, day1);
    await message('inq', 'm2', dana, day1);
    await message('inq', 'm3', marcus, day1);
    await message('inq', 'm4', marcus, day2);
    await thread('peer', { type: 'peer', userUid: marcus, senderFarmSlug: 'stone-ridge', breederName: 'Dana', peerParticipantNames: { [marcus]: 'Stone Ridge', [dana]: 'Dana' } });
    await message('peer', 'm5', marcus, day1);
    await message('peer', 'm6', dana, day1);
    await thread('support_x', { type: 'support', userUid: dana, userName: 'Dana', breederName: 'Site Support' });
    await message('support_x', 'm7', dana, day1);

    await asAdmin();
    const { conversations } = await loadActivity('2026-06-10', '2026-06-11');
    expect(conversations.map(c => [c.day, c.from, c.to, c.aboutAd, c.sentByFarm, c.count]).sort()).toEqual([
      ['2026-06-10', 'Dana', 'Stone Ridge', false, false, 2],
      ['2026-06-10', 'Dana', 'Stone Ridge', true, false, 1],
      ['2026-06-10', 'Stone Ridge', 'Dana', false, true, 1],
      ['2026-06-10', 'Stone Ridge', 'Dana', true, true, 1],
      ['2026-06-11', 'Stone Ridge', 'Dana', false, true, 1],
    ]);
    expect(JSON.stringify(conversations)).not.toContain('private words');
  }, 30000);

  const sources = {
    'ad reviews': () => collection(db, 'draft_classified_history'),
    'farm history': () => collection(db, 'draft_profile_history'),
    memberships: () => collection(db, 'memberships'),
    conversations: () => collection(db, 'inquiry_threads'),
    messages: () => collectionGroup(db, 'messages'),
    'ad renewals': () => collectionGroup(db, 'actions'),
  };
  it.each(Object.entries(sources))('only lets admins read %s', async (_name, source) => {
    await logout();
    await expect(getDocs(source())).rejects.toMatchObject({ code: 'permission-denied' });
    await signInWithEmailAndPassword(auth, 'dana@example.com', 'password123');
    await expect(getDocs(source())).rejects.toMatchObject({ code: 'permission-denied' });
    await asAdmin();
    await expect(getDocs(source())).resolves.toBeDefined();
  }, 30000);
});

describe('dates', () => {
  it('finds midnight in Connecticut in winter, summer and on clock-change days', () => {
    expect(startOfDay('2027-01-15').toISOString()).toBe('2027-01-15T05:00:00.000Z');
    expect(startOfDay('2026-07-15').toISOString()).toBe('2026-07-15T04:00:00.000Z');
    expect(startOfDay('2027-03-14').toISOString()).toBe('2027-03-14T05:00:00.000Z');
    expect(startOfDay('2026-11-01').toISOString()).toBe('2026-11-01T04:00:00.000Z');
  });

  it('turns down empty, half-typed and backwards ranges', () => {
    expect(isValidRange('2027-01-01', '2027-01-01')).toBe(true);
    expect(isValidRange('', '2027-01-31')).toBe(false);
    expect(isValidRange('0002-01-01', '2027-01-31')).toBe(false);
    expect(isValidRange('2027-02-01', '2027-01-31')).toBe(false);
  });
});
