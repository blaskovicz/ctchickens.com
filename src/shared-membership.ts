// Membership types and date rules — copied to functions/src/shared-membership.ts via
// the functions prebuild step, so the admin page and the server always agree.
//
// All dates are 'YYYY-MM-DD' calendar days in Connecticut time. They compare
// correctly as plain strings.

export const MEMBERSHIP_GRACE_DAYS = 30;
export const MEMBERSHIP_DUE_SOON_DAYS = 30;
// Catches mistyped years: a date field turns "26" into the year 0026.
export const MEMBERSHIP_FIRST_YEAR = 2020;

// Founders (first-year joiners) keep their rate for life, however long they lapse.
export type MembershipPlan = 'founder' | 'standard';
export const PLAN_RATE_CENTS: Record<MembershipPlan, number> = {
  founder: 2500,
  standard: 4900,
};

export const PAYMENT_METHODS = ['paypal', 'venmo', 'zelle', 'cash', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export type ThankYouChannel = 'email' | 'chat';

/** What the farm looked like before a log entry, so the entry can be undone exactly. */
export interface MembershipSnapshot {
  plan: MembershipPlan | null;
  comp: boolean;
  paidThrough: string | null;
  verified: boolean;
  memberSince: number | null;
}

export interface MembershipLogEntry {
  id: string;
  // 'imported' marks a farm that was already verified when tracking began.
  type: 'payment' | 'comp' | 'removed' | 'imported';
  date: string;
  note: string;
  recordedBy: string;
  recordedAt: string; // ISO timestamp
  before: MembershipSnapshot;
  // Payments only
  amountCents?: number;
  method?: PaymentMethod;
  reference?: string;
  periodStart?: string;
  periodEnd?: string;
  // How the owner was thanked. Empty if that was asked for and nothing got through.
  thankYou?: ThankYouChannel[];
  // Set when the entry was undone. Entries are never deleted.
  undoneAt?: string;
  undoneBy?: string;
}

/** A renewal reminder that was sent, and the due date it was about. */
export interface MembershipReminder {
  dueDate: string;
  stage: 'soon' | 'due' | 'late';
  sentAt: string; // ISO timestamp
}

/** memberships/{slug} — private; written only by updateMembership and sweepMembershipReminders. */
export interface Membership {
  plan: MembershipPlan | null;
  comp: boolean; // free, never expires
  paidThrough: string | null;
  log: MembershipLogEntry[];
  reminders?: MembershipReminder[]; // every one sent, oldest first, so none repeats
}

export type MembershipRequest = { slug: string; entryId: string; note?: string } & (
  | { action: 'payment'; date: string; plan: MembershipPlan; amountCents: number; method: PaymentMethod; reference?: string; thankYou?: boolean }
  | { action: 'comp'; date: string; plan: MembershipPlan }
  | { action: 'import'; memberSince: number }
  | { action: 'remove' }
  | { action: 'undo' }
);

export function todayInConnecticut(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
}

export function isValidDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day;
}

/** A real day an admin may record: not in the future and not a mistyped year. */
export function isRecordableDay(day: unknown, today: string): day is string {
  return isValidDay(day) && day >= `${MEMBERSHIP_FIRST_YEAR}-01-01` && day <= today;
}

export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The same day next year; Feb 29 becomes Feb 28. */
export function addYear(day: string): string {
  const monthDay = day.slice(4) === '-02-29' ? '-02-28' : day.slice(4);
  return `${Number(day.slice(0, 4)) + 1}${monthDay}`;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/**
 * The 12 months a payment covers. Paying early or within the grace period continues
 * from the old due date; a first payment, or one after a lapse, starts the day it was paid.
 */
export function paymentPeriod(paidThrough: string | null, paidAt: string): { start: string; end: string } {
  const start = paidThrough && paidAt <= addDays(paidThrough, MEMBERSHIP_GRACE_DAYS) ? paidThrough : paidAt;
  return { start, end: addYear(start) };
}

export type MembershipState = 'comp' | 'current' | 'due-soon' | 'overdue' | 'lapsed' | 'no-date' | 'none';

/** 'no-date' is a farm verified before memberships were tracked, still to be backfilled. */
export function membershipState(
  membership: Pick<Membership, 'comp' | 'paidThrough'> | null | undefined,
  verified: boolean,
  today: string
): MembershipState {
  if (membership?.comp) return 'comp';
  const due = membership?.paidThrough;
  if (!due) return verified ? 'no-date' : 'none';
  if (today > addDays(due, MEMBERSHIP_GRACE_DAYS)) return 'lapsed';
  if (today > due) return 'overdue';
  if (daysBetween(today, due) <= MEMBERSHIP_DUE_SOON_DAYS) return 'due-soon';
  return 'current';
}

export function activeEntries(membership: Membership | null | undefined): MembershipLogEntry[] {
  return (membership?.log ?? []).filter(e => !e.undoneAt);
}

/** What a farm's owner may see. Leaves out notes, references and who recorded each entry. */
export interface MembershipSummary {
  plan: MembershipPlan;
  comp: boolean;
  paidThrough: string | null;
  payments: { date: string; amountCents: number; method: PaymentMethod }[]; // newest first
  // Where to pay. Only sent when a payment is due. Usernames for Venmo and PayPal.Me, an email for Zelle.
  payTo: { venmo: string; paypal: string; zelle: string } | null;
}

/** True when the owner should be asked to pay: due soon, late, or a past member. */
export function isPaymentDue(
  summary: Pick<MembershipSummary, 'comp' | 'paidThrough' | 'payments'>,
  verified: boolean,
  today: string
): boolean {
  if (!verified) return summary.payments.length > 0;
  return ['due-soon', 'overdue', 'lapsed'].includes(membershipState(summary, verified, today));
}
