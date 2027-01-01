import type { Firestore } from 'firebase-admin/firestore';
import { activeEntries } from './shared-membership';
import type { Membership, MembershipLogEntry, ThankYouChannel } from './shared-membership';
import { farmNameOf, farmUrlOf, firstNameOf, memberChatText, sendToMember } from './memberMessages';
import type { MemberMessage, SendMemberEmail } from './memberMessages';

// Well under the function's own 60 seconds. If that ran out first, a saved payment would look
// like it failed, and the admin might record it again.
const EMAIL_TIMEOUT_MS = 20_000;

function withTimeout(work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Email timed out')), EMAIL_TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

const longDate = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

export function thankYouMessage(params: {
  slug: string;
  businessName: string;
  ownerName: string | undefined;
  amountCents: number;
  paidThrough: string;
  renewal: boolean;
}): MemberMessage {
  const { slug, amountCents, paidThrough, renewal } = params;
  const farm = farmNameOf(params.businessName);
  const amount = `$${(amountCents / 100).toFixed(amountCents % 100 ? 2 : 0)}`;
  return {
    subject: `Your ${farm} membership is ${renewal ? 'renewed' : 'active'}`,
    firstName: firstNameOf(params.ownerName),
    lines: [
      `Thank you! We have received and recorded your ${amount} payment for your ${farm} membership${renewal ? ' renewal' : ''}. You're all set through ${longDate(paidThrough)}.`,
      `Thank you for ${renewal ? 'continuing to support' : 'supporting'} our site!`,
    ],
    farmUrl: farmUrlOf(slug),
  };
}

/**
 * Thanks a farm's owner for a payment that was just recorded, and notes on the entry what
 * went out. Call it only when the payment was newly saved, so a retry can't thank twice.
 * Never throws: the payment is already saved, and failing here would suggest it wasn't.
 */
export async function sendPaymentThankYou(
  db: Firestore,
  params: { slug: string; entryId: string; adminUid: string },
  sendEmail: SendMemberEmail
): Promise<ThankYouChannel[]> {
  const { slug, entryId, adminUid } = params;
  const label = `[sendPaymentThankYou] ${slug}:`;
  const sent: ThankYouChannel[] = [];
  try {
    const membershipRef = db.collection('memberships').doc(slug);
    const [membershipSnap, listingSnap] = await Promise.all([
      membershipRef.get(),
      db.collection('directory_members').doc(slug).get(),
    ]);
    const payments = activeEntries(membershipSnap.data() as Membership | undefined).filter(e => e.type === 'payment');
    const entry = payments.find(e => e.id === entryId);
    const listing = listingSnap.data();
    const ownerUid: string | undefined = listing?.account?.ownerUid;
    if (!entry || !ownerUid) return sent;

    const owner = (await db.collection('users').doc(ownerUid).get()).data() ?? {};
    const message = thankYouMessage({
      slug,
      businessName: listing?.profile?.businessName || slug,
      ownerName: owner.displayName,
      amountCents: entry.amountCents!,
      paidThrough: entry.periodEnd!,
      renewal: payments[0]!.id !== entryId,
    });
    const { emailed, chatted } = await sendToMember(
      db, { ownerUid, owner, adminUid, message, chatText: memberChatText(message), label },
      (to, m) => withTimeout(sendEmail(to, m))
    );
    if (emailed) sent.push('email');
    if (chatted) sent.push('chat');

    if (sent.length) {
      await db.runTransaction(async (tx) => {
        // Read again: the entry may have been undone while the messages were going out.
        const log = ((await tx.get(membershipRef)).data() as Membership).log;
        tx.update(membershipRef, { log: log.map((e): MembershipLogEntry => e.id === entryId ? { ...e, thankYou: sent } : e) });
      });
    }
  } catch (err) {
    console.error(`${label} Failed`, err);
  }
  console.log(`${label} Sent`, sent);
  return sent;
}
