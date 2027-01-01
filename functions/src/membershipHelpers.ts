import { HttpsError } from 'firebase-functions/v2/https';
import type { Firestore } from 'firebase-admin/firestore';
import {
  MEMBERSHIP_FIRST_YEAR,
  MEMBERSHIP_GRACE_DAYS,
  PAYMENT_METHODS,
  activeEntries,
  addDays,
  isRecordableDay,
  isPaymentDue,
  isValidDay,
  paymentPeriod,
  todayInConnecticut,
} from './shared-membership';
import type { Membership, MembershipLogEntry, MembershipRequest, MembershipSnapshot, MembershipSummary } from './shared-membership';

const MAX_TEXT = 500;
const MAX_FARMS = 50;
const PAY_TO = { venmo: 'ZachAuclair', paypal: 'ZachAuclair', zelle: 'admin@ctchickens.com' };

const bad = (message: string) => new HttpsError('invalid-argument', message);
const refuse = (message: string) => new HttpsError('failed-precondition', message);

function cleanText(value: unknown, field: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > MAX_TEXT) throw bad(`${field} must be text under ${MAX_TEXT} characters.`);
  return value.trim();
}

function checkDate(date: unknown, today: string): string {
  if (!isValidDay(date)) throw bad('Enter a valid date.');
  if (date > today) throw bad("The date can't be in the future.");
  if (!isRecordableDay(date, today)) throw bad(`The year must be ${MEMBERSHIP_FIRST_YEAR} or later.`);
  return date;
}

function checkPlan(plan: unknown): 'founder' | 'standard' {
  if (plan !== 'founder' && plan !== 'standard') throw bad('Choose the founder or standard plan.');
  return plan;
}

/**
 * Works out the new membership record and the listing's verified state for one admin
 * action. Pure, so every rule can be tested without Firestore. Returns null when the
 * action was already applied (a double click or a retry).
 */
export function applyMembershipAction(
  current: Membership | null,
  listing: { verified: boolean; memberSince: number | null; foundingMember: boolean },
  request: MembershipRequest,
  adminUid: string,
  now: Date
): { membership: Membership; verified: boolean; memberSince: number | null } | null {
  const today = todayInConnecticut(now);
  const membership: Membership = current ?? { plan: null, comp: false, paidThrough: null, log: [] };
  const existing = membership.log.find(e => e.id === request.entryId);
  const active = activeEntries(membership);

  if (request.action === 'undo') {
    if (!existing) throw new HttpsError('not-found', 'That entry no longer exists.');
    if (existing.undoneAt) return null;
    if (active[active.length - 1]?.id !== existing.id) throw refuse('Only the most recent entry can be undone.');
    const { plan, comp, paidThrough, verified, memberSince } = existing.before;
    return {
      membership: {
        plan,
        comp,
        paidThrough,
        log: membership.log.map(e =>
          e.id === existing.id ? { ...e, undoneAt: now.toISOString(), undoneBy: adminUid } : e
        ),
      },
      verified,
      memberSince,
    };
  }

  if (existing) return null;

  const before: MembershipSnapshot = {
    plan: membership.plan,
    comp: membership.comp,
    paidThrough: membership.paidThrough,
    verified: listing.verified,
    memberSince: listing.memberSince,
  };
  const base = {
    id: request.entryId,
    note: cleanText(request.note, 'Note'),
    recordedBy: adminUid,
    recordedAt: now.toISOString(),
    before,
  };

  if (request.action === 'remove') {
    if (!listing.verified) throw refuse("This farm isn't verified.");
    const entry: MembershipLogEntry = { ...base, type: 'removed', date: today };
    return {
      membership: { plan: membership.plan, comp: false, paidThrough: null, log: [...membership.log, entry] },
      verified: false,
      memberSince: listing.memberSince,
    };
  }

  // The founder rate is for life, so nothing here can move a founder to another plan.
  const isFounder = listing.foundingMember || membership.plan === 'founder';

  if (request.action === 'import') {
    if (!listing.verified) throw refuse("This farm isn't verified.");
    // Running the import again must not touch farms that already have a record.
    if (active.length > 0) return null;
    const year = request.memberSince;
    if (!Number.isInteger(year) || year < MEMBERSHIP_FIRST_YEAR || year > Number(today.slice(0, 4))) throw bad('Enter a valid year.');
    const entry: MembershipLogEntry = { ...base, type: 'imported', date: today };
    return {
      // No due date: it stays unknown until the farm's real payment is recorded.
      membership: { plan: isFounder ? 'founder' : null, comp: false, paidThrough: null, log: [...membership.log, entry] },
      verified: true,
      memberSince: Math.min(listing.memberSince ?? Infinity, year),
    };
  }

  const date = checkDate(request.date, today);
  const plan = isFounder ? 'founder' : checkPlan(request.plan);
  const memberSince = Math.min(listing.memberSince ?? Infinity, Number(date.slice(0, 4)));

  if (request.action === 'comp') {
    const entry: MembershipLogEntry = { ...base, type: 'comp', date };
    return {
      membership: { plan, comp: true, paidThrough: null, log: [...membership.log, entry] },
      verified: true,
      memberSince,
    };
  }

  if (request.action !== 'payment') throw bad('Unknown action.');
  if (!Number.isInteger(request.amountCents) || request.amountCents <= 0 || request.amountCents > 100000) {
    throw bad('Enter an amount between $0.01 and $1,000.');
  }
  if (!PAYMENT_METHODS.includes(request.method)) throw bad('Choose a payment method.');
  const lastPayment = [...active].reverse().find(e => e.type === 'payment');
  if (lastPayment && date < lastPayment.date) {
    throw refuse(`Record payments in date order. The latest one is dated ${lastPayment.date}.`);
  }

  const period = paymentPeriod(membership.paidThrough, date);
  const entry: MembershipLogEntry = {
    ...base,
    type: 'payment',
    date,
    amountCents: request.amountCents,
    method: request.method,
    reference: cleanText(request.reference, 'Reference'),
    periodStart: period.start,
    periodEnd: period.end,
    // Filled in by sendPaymentThankYou once it has gone out.
    ...(request.thankYou === true ? { thankYou: [] } : {}),
  };
  return {
    membership: { plan, comp: false, paidThrough: period.end, log: [...membership.log, entry] },
    // Entering an old payment that has already run out must not turn a badge on.
    verified: listing.verified || today <= addDays(period.end, MEMBERSHIP_GRACE_DAYS),
    memberSince,
  };
}

/** Applies one admin action to memberships/{slug} and the public listing, atomically. */
export async function updateMembershipRecord(
  db: Firestore,
  request: MembershipRequest,
  adminUid: string,
  now: Date = new Date()
): Promise<{ applied: boolean }> {
  for (const [field, value] of [['slug', request?.slug], ['entryId', request?.entryId]] as const) {
    if (typeof value !== 'string' || !/^[^/]{1,200}$/.test(value)) throw bad(`${field} is required.`);
  }
  const listingRef = db.collection('directory_members').doc(request.slug);
  const membershipRef = db.collection('memberships').doc(request.slug);

  return db.runTransaction(async (tx) => {
    const [listingSnap, membershipSnap] = await Promise.all([tx.get(listingRef), tx.get(membershipRef)]);
    const account = listingSnap.data()?.account;
    if (account?.status !== 'published') throw refuse('This farm needs a published listing first.');

    const result = applyMembershipAction(
      membershipSnap.exists ? (membershipSnap.data() as Membership) : null,
      {
        verified: account.isVerified === true,
        memberSince: account.memberSince ?? null,
        foundingMember: !!account.foundingMember,
      },
      request,
      adminUid,
      now
    );
    if (!result) return { applied: false };

    // Keep the reminder record, so undoing a payment can't send the same reminder again.
    const reminders = (membershipSnap.data() as Membership | undefined)?.reminders;
    tx.set(membershipRef, { ...result.membership, ...(reminders ? { reminders } : {}) });
    // Leave account.updatedAt alone: it orders the directory and the weekly featured farm.
    tx.update(listingRef, {
      'account.isVerified': result.verified,
      'account.memberSince': result.memberSince,
    });
    return { applied: true };
  });
}

/** The parts of a membership its owner may see. */
export function summarizeMembership(
  membership: Membership | null,
  listing: { verified: boolean; foundingMember: boolean },
  now: Date
): MembershipSummary {
  const summary = {
    plan: listing.foundingMember || membership?.plan === 'founder' ? 'founder' as const : 'standard' as const,
    comp: membership?.comp ?? false,
    paidThrough: membership?.paidThrough ?? null,
    payments: activeEntries(membership)
      .filter(e => e.type === 'payment')
      .map(e => ({ date: e.date, amountCents: e.amountCents!, method: e.method! }))
      .reverse(),
  };
  const due = isPaymentDue(summary, listing.verified, todayInConnecticut(now));
  return { ...summary, payTo: due ? PAY_TO : null };
}

/** Membership summaries by slug, for farms the caller owns (or any farm, for an admin). */
export async function getMembershipSummaries(
  db: Firestore,
  slugs: unknown,
  callerUid: string,
  now: Date = new Date()
): Promise<Record<string, MembershipSummary>> {
  if (!Array.isArray(slugs) || slugs.length === 0 || slugs.length > MAX_FARMS
    || slugs.some(s => typeof s !== 'string' || !/^[^/]{1,200}$/.test(s))) throw bad('Choose at least one farm.');
  const unique = [...new Set(slugs as string[])];
  const caller = await db.collection('users').doc(callerUid).get();
  const isAdmin = caller.data()?.isAdmin === true;
  const result: Record<string, MembershipSummary> = {};
  await Promise.all(unique.map(async (slug) => {
    const [listing, membership] = await Promise.all([
      db.collection('directory_members').doc(slug).get(),
      db.collection('memberships').doc(slug).get(),
    ]);
    const account = listing.data()?.account;
    if (!isAdmin && account?.ownerUid !== callerUid) throw new HttpsError('permission-denied', "You don't own this farm.");
    result[slug] = summarizeMembership(
      (membership.data() as Membership | undefined) ?? null,
      { verified: account?.isVerified === true, foundingMember: !!account?.foundingMember },
      now
    );
  }));
  return result;
}
