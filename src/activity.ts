// What happened on the site, for the admin Activity page. Nothing is logged just for this:
// it reads the records the site already keeps, all of them admin-only in firestore.rules.
import { collection, collectionGroup, doc, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { readOnce } from './firestoreReads';
import { formatMoney } from './membership-format';
import { MEMBERSHIP_FIRST_YEAR, activeEntries, addDays, isValidDay, todayInConnecticut } from './shared-membership';
import type { Membership } from './shared-membership';
import type { InquiryThread } from './types';

export type ActivityKind = 'ad-posted' | 'ad-rejected' | 'ad-renewed' | 'ad-reposted' | 'farm-published' | 'farm-updated' | 'payment';

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  // The Connecticut day the member did it. Ads and farm changes are dated by when they were
  // sent in, not when an admin got to them, so a slow review can't move them to another month.
  day: string;
  at: number; // for sorting
  personId: string | null; // null when an admin edited the live farm, so it isn't credited to the owner
  person: string;
  subject: string; // the ad title or farm name
  link: string | null;
  hasPhoto: boolean; // for a farm, a logo or a gallery photo
}

/** One person's side of one conversation on one day. The text of the messages is never kept. */
export interface ConversationCount {
  day: string;
  at: number; // latest message
  from: string;
  to: string;
  aboutAd: boolean;
  sentByFarm: boolean;
  count: number;
}

export interface Activity {
  items: ActivityItem[];
  conversations: ConversationCount[];
}

/** Catches half-typed dates, which would otherwise load everything since the year 2. */
export const isValidRange = (from: string, to: string) =>
  isValidDay(from) && isValidDay(to) && from >= `${MEMBERSHIP_FIRST_YEAR}-01-01` && from <= to;

/** Midnight in Connecticut, which is 4:00 or 5:00 UTC depending on the season. */
export function startOfDay(day: string): Date {
  const summer = new Date(`${day}T04:00:00Z`);
  return todayInConnecticut(summer) === day ? summer : new Date(`${day}T05:00:00Z`);
}

const during = (source: any, field: string, from: string, to: string) =>
  readOnce(query(source, where(field, '>=', startOfDay(from)), where(field, '<', startOfDay(addDays(to, 1)))));

const when = (timestamp: any) => {
  const date: Date = timestamp.toDate();
  return { day: todayInConnecticut(date), at: date.getTime() };
};

async function loadAds(from: string, to: string): Promise<ActivityItem[]> {
  const [reviews, actions, live] = await Promise.all([
    during(collection(db, 'draft_classified_history'), 'snapshot.created_at', from, to),
    during(collectionGroup(db, 'actions'), 'created_at', from, to),
    during(collection(db, 'classifieds'), 'created_at', from, to),
  ]);

  const reviewed = reviews.docs.map((d): ActivityItem => {
    const { draft_meta: meta, snapshot } = d.data();
    const approved = meta.status === 'approved';
    return {
      id: `review-${d.id}`,
      kind: approved ? 'ad-posted' : 'ad-rejected',
      ...when(snapshot.created_at),
      personId: meta.owner_uid,
      person: snapshot.display_name,
      subject: snapshot.title,
      link: approved ? `/classified/${d.id}` : null,
      hasPhoto: !!snapshot.image_url,
    };
  });

  const renewed = await Promise.all(actions.docs
    .filter(d => d.data().action === 'renew')
    .map(async (d): Promise<ActivityItem> => {
      const adRef = d.ref.parent.parent!;
      const ad = (await readOnce(adRef)).data();
      return {
        id: `renew-${d.id}`,
        kind: 'ad-renewed',
        ...when(d.data().created_at),
        personId: d.data().owner_uid,
        person: ad?.display_name ?? '',
        subject: ad?.title ?? 'Deleted ad',
        link: ad ? `/classified/${adRef.id}` : null,
        hasPhoto: !!ad?.image_url,
      };
    }));

  // Reposting an expired ad skips review, so it only shows up as a new live ad.
  const reposted = live.docs
    .filter(d => d.data().cloned_from)
    .map((d): ActivityItem => {
      const ad = d.data();
      return {
        id: `repost-${d.id}`,
        kind: 'ad-reposted',
        ...when(ad.created_at),
        personId: ad.owner_uid,
        person: ad.display_name,
        subject: ad.title,
        link: `/classified/${d.id}`,
        hasPhoto: !!ad.image_url,
      };
    });

  return [...reviewed, ...renewed, ...reposted];
}

async function loadFarms(from: string, to: string): Promise<ActivityItem[]> {
  const history = await during(collection(db, 'draft_profile_history'), 'draft_meta.updatedAt', from, to);
  return history.docs
    .filter(d => d.data().draft_meta.status === 'published')
    .map((d): ActivityItem => {
      const { draft_meta: meta, snapshot, slug } = d.data();
      return {
        id: `farm-${d.id}`,
        // Records from before first_publish existed can't be told apart, so they show as updates.
        kind: meta.first_publish ? 'farm-published' : 'farm-updated',
        ...when(meta.updatedAt),
        // Only drafts carry this. Without it, an admin edited the live page directly.
        personId: snapshot.draft_owner_uid ?? null,
        person: snapshot.draft_owner_uid ? '' : 'Admin',
        subject: snapshot.profile?.businessName || slug,
        link: `/directory/${slug}`,
        hasPhoto: !!(snapshot.media?.logoUrl || snapshot.media?.galleryUrls?.length),
      };
    });
}

async function loadPayments(from: string, to: string): Promise<ActivityItem[]> {
  const memberships = await readOnce(collection(db, 'memberships'));
  const paid = memberships.docs
    .map(d => ({
      slug: d.id,
      payments: activeEntries(d.data() as Membership).filter(e => e.type === 'payment' && e.date >= from && e.date <= to),
    }))
    .filter(({ payments }) => payments.length);

  const perFarm = await Promise.all(paid.map(async ({ slug, payments }) => {
    const farm = (await readOnce(doc(db, 'directory_members', slug))).data();
    const name = farm?.profile?.businessName || slug;
    return payments.map((entry): ActivityItem => ({
      id: `payment-${entry.id}`,
      kind: 'payment',
      day: entry.date,
      at: startOfDay(entry.date).getTime(),
      personId: farm?.account?.ownerUid || `farm:${slug}`,
      person: name,
      subject: `${name}, ${formatMoney(entry.amountCents!)}`,
      link: farm ? `/directory/${slug}` : null,
      hasPhoto: false,
    }));
  }));
  return perFarm.flat();
}

async function loadConversations(from: string, to: string): Promise<ConversationCount[]> {
  const [messages, threads] = await Promise.all([
    during(collectionGroup(db, 'messages'), 'createdAt', from, to),
    // Every message also bumps its thread, so this covers all the messages above.
    readOnce(query(collection(db, 'inquiry_threads'), where('updatedAt', '>=', startOfDay(from)))),
  ]);
  const threadById = new Map(threads.docs.map(d => [d.id, d.data() as InquiryThread]));

  const counts = new Map<string, ConversationCount>();
  for (const message of messages.docs) {
    const threadId = message.ref.parent.parent!.id;
    const thread = threadById.get(threadId);
    // Support chats are left out: one announcement would look like a message to every farm.
    if (!thread || thread.type === 'support') continue;

    const { senderUid, createdAt } = message.data();
    const { day, at } = when(createdAt);
    const startedIt = senderUid === thread.userUid;
    const starter = thread.peerParticipantNames?.[thread.userUid] || thread.userName || 'User';
    const key = `${day} ${threadId} ${startedIt}`;
    const existing = counts.get(key);
    if (existing) {
      existing.count++;
      existing.at = Math.max(existing.at, at);
      continue;
    }
    counts.set(key, {
      day,
      at,
      from: startedIt ? starter : thread.breederName,
      to: startedIt ? thread.breederName : starter,
      aboutAd: thread.type === 'peer', // these only start from an ad
      // A farm is on the receiving end of an inquiry, and can start a direct chat as itself.
      sentByFarm: thread.type === 'peer' ? startedIt && !!thread.senderFarmSlug : !startedIt,
      count: 1,
    });
  }
  return [...counts.values()];
}

async function withNames(items: ActivityItem[]): Promise<ActivityItem[]> {
  const uids = [...new Set(items.map(i => i.personId).filter((id): id is string => !!id && !id.startsWith('farm:')))];
  const users = await Promise.all(uids.map(uid => readOnce(doc(db, 'users', uid))));
  const names = new Map(users.map(u => [u.id, u.data()?.displayName as string | undefined]));
  return items.map(i => i.personId ? { ...i, person: names.get(i.personId) || i.person || 'Unknown' } : i);
}

/** Everything that happened from one day to another, including both. */
export async function loadActivity(from: string, to: string): Promise<Activity> {
  const [ads, farms, payments, conversations] = await Promise.all([
    loadAds(from, to), loadFarms(from, to), loadPayments(from, to), loadConversations(from, to),
  ]);
  return { items: await withNames([...ads, ...farms, ...payments]), conversations };
}
