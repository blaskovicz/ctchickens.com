import { FieldValue } from 'firebase-admin/firestore';

/**
 * Records who an announcement has gone to and reports repeats, so someone picked as
 * both a user and a farm owner, or who owns several farms, only gets it once.
 *
 * @param seen - Set shared across one send; updated by this call.
 * @returns true if this person was already handled in this send.
 */
export function isRepeatRecipient(
  seen: Set<string>,
  uid: string | undefined,
  email: string | undefined
): boolean {
  const keys = [
    uid && `uid:${uid}`,
    email && `email:${email.trim().toLowerCase()}`,
  ].filter((k): k is string => !!k);
  const repeat = keys.some(k => seen.has(k));
  keys.forEach(k => seen.add(k));
  return repeat;
}

/**
 * Adds an announcement to the recipient's support thread, creating the thread if needed.
 *
 * Support threads are shared by all admins, so anyone can pick up a reply. New ones start
 * closed to stay out of the open-ticket list; maybeReopenSupportThread opens them when the
 * recipient writes back. Existing threads keep their current status.
 *
 * Push notifications are sent by onInquiryMessageCreated when the message is written.
 *
 * @param emailed - Whether the announcement email went out. If so, the recipient is marked
 *   as notified in the same write as `updatedAt`, so both get the same server timestamp and
 *   sweepUnreadThreadNotifications won't send a second email about it.
 */
export async function postAnnouncementToSupportThread(
  db: any,
  params: {
    recipientUid: string;
    recipientName: string;
    adminUid: string;
    adminName: string;
    text: string;
    emailed: boolean;
  }
): Promise<void> {
  const { recipientUid, recipientName, adminUid, adminName, text, emailed } = params;
  const threadRef = db.collection('inquiry_threads').doc(`support_${recipientUid}`);
  const lastMessage = text.substring(0, 50) + (text.length > 50 ? '...' : '');

  await db.runTransaction(async (tx: any) => {
    const threadSnap = await tx.get(threadRef);
    const now = FieldValue.serverTimestamp();

    if (threadSnap.exists) {
      tx.update(threadRef, {
        lastMessage,
        updatedAt: now,
        [`unreadCount.${recipientUid}`]: FieldValue.increment(1),
        ...(emailed ? { [`lastNotifiedAt.${recipientUid}`]: now } : {}),
      });
    } else {
      tx.set(threadRef, {
        participants: [recipientUid, 'admin'],
        type: 'support',
        status: 'closed',
        startedByAdmin: true,
        userUid: recipientUid,
        userName: recipientName,
        breederSlug: 'support',
        breederName: 'Site Support',
        lastMessage,
        updatedAt: now,
        unreadCount: { [recipientUid]: 1 },
        ...(emailed ? { lastNotifiedAt: { [recipientUid]: now } } : {}),
      });
    }

    tx.set(threadRef.collection('messages').doc(), {
      senderUid: adminUid,
      senderName: adminName,
      text,
      createdAt: now,
      read: false,
    });
  });
}
