import type { Firestore } from 'firebase-admin/firestore';
import { siteLink } from './siteLinks';
import { postAnnouncementToSupportThread } from './announcementHelpers';

/** A message to a farm's owner about their membership, sent by email and support chat. */
export interface MemberMessage {
  subject: string;
  firstName: string;
  lines: string[];
  farmUrl: string;
}

export type SendMemberEmail = (to: string, message: MemberMessage) => Promise<void>;

export const firstNameOf = (name: string | undefined) => name?.trim().split(/\s+/)[0] || 'there';

/** Some listings carry the owner's name in brackets, which reads oddly in a message to them. */
export const farmNameOf = (businessName: string) => businessName.replace(/\s*\([^)]*\)\s*$/, '');

export const farmUrlOf = (slug: string) => siteLink(`/directory/${slug}`);

export const memberChatText = (m: MemberMessage) =>
  [`Hi ${m.firstName}!`, ...m.lines, `[Open your farm page](${m.farmUrl})`].join('\n\n');

/** Sends by email, then chat, and reports what worked. One failing doesn't stop the other. */
export async function sendToMember(
  db: Firestore,
  params: {
    ownerUid: string;
    owner: { displayName?: string; email?: string; localEmail?: string };
    adminUid: string | undefined; // who the chat comes from
    message: MemberMessage;
    chatText: string;
    label: string; // for the logs
  },
  sendEmail: SendMemberEmail
): Promise<{ emailed: boolean; chatted: boolean }> {
  const { ownerUid, owner, adminUid, message, chatText, label } = params;

  let emailed = false;
  const email = owner.localEmail || owner.email;
  if (email) {
    try {
      await sendEmail(email, message);
      emailed = true;
    } catch (err) {
      console.error(`${label} Email failed`, err);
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
        text: chatText,
        emailed,
      });
      chatted = true;
    } catch (err) {
      console.error(`${label} Chat failed`, err);
    }
  }
  return { emailed, chatted };
}
