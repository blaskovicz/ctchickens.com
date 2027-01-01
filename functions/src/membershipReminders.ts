import type { Firestore } from 'firebase-admin/firestore';
import {
  MEMBERSHIP_DUE_SOON_DAYS,
  MEMBERSHIP_GRACE_DAYS,
  PLAN_RATE_CENTS,
  activeEntries,
  addDays,
  daysBetween,
  todayInConnecticut,
} from './shared-membership';
import type { Membership, MembershipReminder } from './shared-membership';
import { siteLink } from './siteLinks';
import { postAnnouncementToSupportThread } from './announcementHelpers';

// A last reminder one week before the grace period runs out.
const LATE_REMINDER_DAYS = MEMBERSHIP_GRACE_DAYS - 7;

export interface ReminderMessage {
  subject: string;
  firstName: string;
  lines: string[];
  farmUrl: string;
}

/**
 * The reminder a farm should get today, or null. Each one goes out once per due date, and
 * renewing moves the due date, which starts a fresh set. If the job misses a day, the
 * reminder goes out on the next run.
 */
export function reminderToSend(
  membership: Pick<Membership, 'comp' | 'paidThrough' | 'reminders'>,
  verified: boolean,
  today: string
): MembershipReminder['stage'] | null {
  const due = membership.paidThrough;
  if (!verified || membership.comp || !due) return null;
  const daysLate = daysBetween(due, today);
  if (daysLate < -MEMBERSHIP_DUE_SOON_DAYS || daysLate > MEMBERSHIP_GRACE_DAYS) return null;
  const stage = daysLate < 0 ? 'soon' : daysLate < LATE_REMINDER_DAYS ? 'due' : 'late';
  return membership.reminders?.some(r => r.dueDate === due && r.stage === stage) ? null : stage;
}

const longDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' });

export function reminderMessage(params: {
  stage: MembershipReminder['stage'];
  slug: string;
  businessName: string;
  ownerName: string;
  founder: boolean;
  dueDate: string;
  today: string;
}): ReminderMessage {
  const { stage, slug, founder, dueDate, today } = params;
  const farm = params.businessName.replace(/\s*\([^)]*\)\s*$/, '');
  const due = longDay(dueDate);
  const lastDay = longDay(addDays(dueDate, MEMBERSHIP_GRACE_DAYS));
  const price = `$${PLAN_RATE_CENTS[founder ? 'founder' : 'standard'] / 100}`;
  const renew = founder ? `You can renew for another year at your founder rate of ${price}.` : `You can renew for another year for ${price}.`;

  const when = today === dueDate ? 'is up for renewal today' : dueDate > today ? `is up for renewal on ${due}` : `was up for renewal on ${due}`;
  return {
    // Named, so someone with two farms can tell the emails apart.
    subject: stage === 'late' ? `Renew ${farm} by ${lastDay} to keep your Verified badge` : `${farm} ${when}`,
    firstName: params.ownerName.trim().split(/\s+/)[0] || 'there',
    lines: [
      `The CT Chickens membership for ${farm} ${when}. ${renew}`,
      ...(stage === 'late' ? [`Please renew by ${lastDay} to keep your Verified badge.`] : []),
      'Sign in and open your farm page to pay by Venmo, PayPal or Zelle. If you already paid, thank you! We\'ll update your membership within 1–2 business days.',
    ],
    farmUrl: siteLink(`/directory/${slug}`),
  };
}

export const reminderChatText = (m: ReminderMessage) =>
  [`Hi ${m.firstName}!`, ...m.lines, `[Open your farm page](${m.farmUrl})`, 'Reply here if you need help.'].join('\n\n');

/**
 * Sends today's reminders by email and support chat. Each is recorded before it is sent, so
 * a crash can't send it twice. The record is taken back if neither the email nor the chat
 * worked, so the next run tries again.
 */
export async function sendMembershipReminders(
  db: Firestore,
  sendEmail: (to: string, message: ReminderMessage) => Promise<void>,
  now: Date = new Date()
): Promise<{ sent: number; failed: number }> {
  const today = todayInConnecticut(now);
  const memberships = await db.collection('memberships')
    .where('paidThrough', '>=', addDays(today, -MEMBERSHIP_GRACE_DAYS))
    .where('paidThrough', '<=', addDays(today, MEMBERSHIP_DUE_SOON_DAYS))
    .get();

  let sent = 0;
  let failed = 0;
  for (const { id: slug, ref } of memberships.docs) {
    try {
      const claimed = await db.runTransaction(async (tx) => {
        const [membershipSnap, listingSnap] = await Promise.all([
          tx.get(ref),
          tx.get(db.collection('directory_members').doc(slug)),
        ]);
        const membership = membershipSnap.data() as Membership | undefined;
        const listing = listingSnap.data();
        const account = listing?.account;
        if (!membership?.paidThrough || !account?.ownerUid || account.status !== 'published') return null;
        const stage = reminderToSend(membership, account.isVerified === true, today);
        if (!stage) return null;
        const owner = (await tx.get(db.collection('users').doc(account.ownerUid))).data();
        if (!owner) return null;

        const reminder: MembershipReminder = { dueDate: membership.paidThrough, stage, sentAt: now.toISOString() };
        tx.update(ref, { reminders: [...(membership.reminders ?? []), reminder] });
        return {
          owner,
          ownerUid: account.ownerUid as string,
          reminder,
          // The chat needs a sender: the admin who last updated this membership.
          adminUid: activeEntries(membership).slice(-1)[0]?.recordedBy,
          message: reminderMessage({
            stage,
            slug,
            businessName: listing?.profile?.businessName || slug,
            ownerName: owner.displayName || '',
            founder: !!account.foundingMember || membership.plan === 'founder',
            dueDate: membership.paidThrough,
            today,
          }),
        };
      });
      if (!claimed) continue;
      const { owner, ownerUid, reminder, adminUid, message } = claimed;

      let emailed = false;
      const email: string | undefined = owner.localEmail || owner.email;
      if (email) {
        try {
          await sendEmail(email, message);
          emailed = true;
        } catch (err) {
          console.error(`[sendMembershipReminders] Email failed for ${slug}`, err);
        }
      }

      let chatted = false;
      if (adminUid && adminUid !== ownerUid) {
        try {
          const admin = (await db.collection('users').doc(adminUid).get()).data();
          await postAnnouncementToSupportThread(db, {
            recipientUid: ownerUid,
            recipientName: owner.displayName || 'User',
            adminUid,
            adminName: admin?.displayName || 'Site Support',
            text: reminderChatText(message),
            emailed,
          });
          chatted = true;
        } catch (err) {
          console.error(`[sendMembershipReminders] Chat failed for ${slug}`, err);
        }
      }

      if (emailed || chatted) {
        sent++;
        console.log(`[sendMembershipReminders] Reminded ${slug}`, { emailed, chatted });
      } else {
        await db.runTransaction(async (tx) => {
          const current = (await tx.get(ref)).data() as Membership | undefined;
          const reminders = (current?.reminders ?? []).filter(r => r.dueDate !== reminder.dueDate || r.stage !== reminder.stage);
          if (current) tx.update(ref, { reminders });
        });
        failed++;
      }
    } catch (err) {
      failed++;
      console.error(`[sendMembershipReminders] Failed for ${slug}`, err);
    }
  }
  return { sent, failed };
}
