import * as crypto from 'crypto';
import { CLASSIFIED_DURATION_DAYS, CLASSIFIED_RENEWAL_WINDOW_DAYS, CLASSIFIED_EXPIRY_WARNING_DAYS, CLASSIFIED_CLEANUP_AFTER_DAYS } from './shared-config';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { notifyMessageParticipants, sendPushAndPruneStaleTokens, checkTestPushRateLimit } from './pushHelpers';
import { maybeReopenSupportThread } from './threadHelpers';
import { syncThreadReadStatus } from './threadReadStatus';
import { isRepeatRecipient, postAnnouncementToSupportThread } from './announcementHelpers';
import { getMembershipSummaries, updateMembershipRecord } from './membershipHelpers';
import { sendMembershipReminders } from './membershipReminders';
import { sendPaymentThankYou } from './paymentThankYou';
import { hideHenOnBoard, tendFlockFor } from './henFlock';
import { mainHen } from './shared-flock';
import { breedOf } from './henBreeds';
import { buildSharePage, CATEGORY_LABELS } from './sharePreview';
import { siteLink } from './siteLinks';
import type { MembershipRequest } from './shared-membership';
import { getAuth } from 'firebase-admin/auth';
import { getStorage } from 'firebase-admin/storage';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { onObjectFinalized } from 'firebase-functions/v2/storage';
import { beforeUserCreated } from 'firebase-functions/v2/identity';
import { defineSecret } from 'firebase-functions/params';

setGlobalOptions({ region: 'us-east1' });
import { Resend } from 'resend';
import {
  sendWelcomeEmail,
  sendApprovalEmail,
  sendClaimReminderEmail,
  sendVerificationNudgeEmail,
  sendMembershipEmail,
  sendAnnouncementEmail,
  sendVerificationEmail,
  sendLocalEmailSetNotification,
  sendAdminDraftReviewEmail,
  sendAdminBoardHenEmail,
  sendClaimApprovedEmail,
  sendClassifiedSubmittedAdminEmail,
  sendClassifiedSubmittedUserEmail,
  sendClassifiedApprovedEmail,
  sendClassifiedRejectedEmail,
  sendClassifiedExpiryWarningEmail,
  sendClassifiedExpiredEmail,
  sendClassifiedRenewedEmail,
  sendClassifiedClosedEmail,
  sendInquiryBuyerEmail,
  sendInquirySellerEmail,
  sendInquiryAdminUnclaimedEmail,
  sendSupportThreadUserEmail,
  sendSupportThreadAdminEmail,
  sendPeerThreadInitiatorEmail,
  sendUnreadNudgeEmail,
  sendUnreadSupportNudgeEmail,
  formatDisplayName,
} from './emailHelpers';

initializeApp();
const db = getFirestore();
const resendApiKey = defineSecret('RESEND_API_KEY');
const hmacSecret = defineSecret('HMAC_SECRET');

// The emulator suite has no App Check emulator wired up, so enforcing here would
// reject every callable request in local dev and in CI tests that hit the Functions
// emulator directly (see src/__tests__/flows/email_verification.spec.ts).
const ENFORCE_APP_CHECK = process.env.FUNCTIONS_EMULATOR !== 'true';

async function chunkAll<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

function resolveEmail(userData: FirebaseFirestore.DocumentData): string | null {
  if (userData.localEmail) return userData.localEmail;
  return userData.email ?? null;
}

/**
 * Utility to extract the storage path from a Firebase Download URL.
 * URL format: https://firebasestorage.googleapis.com/v0/b/{bucket}/o/{path}?alt=media&token=...
 */
function getStoragePathFromUrl(url: string): string | null {
  try {
    const decodedUrl = decodeURIComponent(url);
    const parts = decodedUrl.split('/o/');
    if (parts.length < 2) return null;
    return parts[1].split('?')[0];
  } catch (e) {
    return null;
  }
}


// Self-heals a missing users doc when a draft_profiles document is created.
// Guards against getRedirectResult failing silently on the client.
async function healUserProfileIfRequired(
  uid: string
): Promise<FirebaseFirestore.DocumentSnapshot | null> {
  const userRef = db.collection('users').doc(uid);
  const userSnap = await userRef.get();
  if (userSnap.exists) return userSnap;

  // users doc is missing — pull data from Auth and create it
  console.error('[healUserProfileIfRequired] Missing users doc detected', { uid });
  try {
    const authUser = await getAuth().getUser(uid);
    await userRef.set({
      displayName: authUser.displayName ?? null,
      email: authUser.email ?? null,
      photoURL: authUser.photoURL ?? null,
      lastLogin: FieldValue.serverTimestamp(),
    }, { merge: true });
    console.log('[healUserProfileIfRequired] users doc created for uid', uid);
    return await userRef.get();
  } catch (e) {
    console.error('[healUserProfileIfRequired] Failed to create users doc', { uid, error: e });
    return null;
  }
}

// Emails admins when a new draft profile is submitted for review.
async function emailAdminsNewDraftIfRequired(
  slug: string,
  draftData: FirebaseFirestore.DocumentData,
  userSnap: FirebaseFirestore.DocumentSnapshot | null,
  resend: InstanceType<typeof Resend>
): Promise<void> {
  const businessName = (draftData.profile?.businessName as string) || slug;
  const town = (draftData.profile?.town as string) || 'Unknown';
  const memberType = (draftData.profile?.memberType as string) || 'breeder';
  const ownerName = (userSnap?.data()?.displayName as string) || 'Unknown';
  const reviewUrl = siteLink(`/directory/${slug}/edit`);

  try {
    await sendAdminDraftReviewEmail(
      'admin@ctchickens.com',
      { businessName, ownerName, town, memberType, reviewUrl },
      resend
    );
    console.log(`[emailAdminsNewDraftIfRequired] Admin review email sent for slug ${slug}`);
  } catch (err) {
    console.error('[emailAdminsNewDraftIfRequired] Failed to send admin review email', { slug, err });
  }
}

export const onDraftProfileCreated = onDocumentCreated(
  { document: 'draft_profiles/{slug}', secrets: [resendApiKey] },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;

    const slug = event.params.slug;
    const ownerUid = data.draft_owner_uid as string | undefined;
    if (!ownerUid) {
      console.error('[onDraftProfileCreated] Missing draft_owner_uid', { slug });
      return;
    }

    const resend = new Resend(resendApiKey.value());
    const userSnap = await healUserProfileIfRequired(ownerUid);
    await emailAdminsNewDraftIfRequired(slug, data, userSnap, resend);
  }
);

// Firebase does not set emailVerified=true for Facebook OAuth users because Facebook's
// OAuth response omits the OIDC email_verified claim. This blocking function corrects
// that at creation time so the first issued token is already verified — required for
// the claim flow security rule (request.auth.token.email_verified == true).
//
// Handler is exported separately for unit testing without importing the Firebase SDK.
export function verifyFacebookEmailHandler(event: { data?: { providerData?: { providerId: string }[]; emailVerified?: boolean } }): { emailVerified: boolean } | undefined {
  const user = event.data;
  if (!user) return undefined;
  const isFacebook = user.providerData?.some(p => p.providerId === 'facebook.com');
  if (isFacebook && !user.emailVerified) {
    return { emailVerified: true };
  }
  return undefined;
}

export const verifyFacebookEmailOnCreate = beforeUserCreated(verifyFacebookEmailHandler);

// Sends a welcome email when a new user document is created (first FB OAuth login)
export const onUserCreated = onDocumentCreated(
  { document: 'users/{uid}', secrets: [resendApiKey] },
  async (event) => {
    const data = event.data?.data();
    if (!data) {
      console.log('No data on user doc, skipping welcome email');
      return;
    }

    const displayName = (data.displayName as string) || '';
    const effectiveEmail = resolveEmail(data);

    if (!effectiveEmail) {
      console.log('No effective email on user doc, skipping welcome email');
      return;
    }

    const resend = new Resend(resendApiKey.value());
    try {
      await sendWelcomeEmail(effectiveEmail, displayName, resend);
      console.log(`Welcome email sent to ${effectiveEmail}`);
    } catch (err) {
      console.error('Failed to send welcome email:', err);
    }
  }
);

// Sends a "farm is live" email when a new draft_profile_history doc is created with status 'published'
export const onDraftProfilePublished = onDocumentCreated(
  { document: 'draft_profile_history/{historyId}', secrets: [resendApiKey] },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;

    // Only fire for published history records
    if (data.draft_meta?.status !== 'published') return;

    const ownerUid = data.draft_meta?.draft_owner_id as string | undefined;
    if (!ownerUid) {
      console.log('No draft_owner_id in history doc, skipping approval email');
      return;
    }

    const slug = data.slug as string;

    let userEmail: string | null = null;
    let displayName: string | undefined;
    try {
      const userDoc = await db.collection('users').doc(ownerUid).get();
      if (!userDoc.exists) {
        console.log(`User doc not found for uid ${ownerUid}`);
        return;
      }
      userEmail = resolveEmail(userDoc.data()!);
      displayName = userDoc.data()?.displayName as string | undefined;
    } catch (err) {
      console.error('Failed to fetch user doc:', err);
      return;
    }

    if (!userEmail) {
      console.log(`No email for owner uid ${ownerUid}, skipping approval email`);
      return;
    }

    const firstName = displayName?.split(' ')[0] || 'there';
    const businessName = (data.snapshot?.profile?.businessName as string) || 'Your farm';
    const profileUrl = siteLink(`/directory/${slug}`);

    // Check verified status from the live listing
    let isVerified = false;
    try {
      const liveDoc = await db.collection('directory_members').doc(slug).get();
      isVerified = liveDoc.data()?.account?.isVerified === true;
    } catch (err) {
      console.error('Failed to fetch live doc for verified status:', err);
    }

    // Count prior published history docs to distinguish first publish from edits
    let isFirstPublish = true;
    try {
      const historySnap = await db.collection('draft_profile_history')
        .where('slug', '==', slug)
        .where('draft_meta.status', '==', 'published')
        .get();
      isFirstPublish = historySnap.size <= 1;
    } catch (err) {
      console.error('Failed to fetch history count:', err);
    }

    const resend = new Resend(resendApiKey.value());
    try {
      await sendApprovalEmail(userEmail, { firstName, businessName, profileUrl, isVerified, isFirstPublish }, resend);
      console.log(`Approval email sent to ${userEmail} for slug ${slug}`);
    } catch (err) {
      console.error('Failed to send approval email:', err);
    }
  }
);

// Admin callable: send bulk emails to users and/or farms
type Recipient =
  | { type: 'user'; uid: string }
  | { type: 'farm'; slug: string };

interface AdminSendEmailPayload {
  recipients: Recipient[];
  template: 'welcome' | 'claim-reminder' | 'verification-nudge' | 'announcement';
  subject: string;
  customBodyHtml?: string;
  // Announcements only: also post customBodyText (Markdown) to each person's support chat.
  alsoChat?: boolean;
  customBodyText?: string;
}

export const adminSendEmail = onCall(
  { secrets: [resendApiKey], enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    // Verify caller is authenticated
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Must be signed in.');
    }

    // Verify caller is admin
    const callerDoc = await db.collection('users').doc(request.auth.uid).get();
    if (callerDoc.data()?.isAdmin !== true) {
      throw new HttpsError('permission-denied', 'Admin access required.');
    }

    const { recipients, template, subject, customBodyHtml, alsoChat, customBodyText } = request.data as AdminSendEmailPayload;

    if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
      throw new HttpsError('invalid-argument', 'recipients must be a non-empty array.');
    }
    if (!template) {
      throw new HttpsError('invalid-argument', 'template is required.');
    }
    if (!subject) {
      throw new HttpsError('invalid-argument', 'subject is required.');
    }

    const chatText = alsoChat && typeof customBodyText === 'string' ? customBodyText.trim() : '';
    if (alsoChat && (template !== 'announcement' || !chatText)) {
      throw new HttpsError('invalid-argument', 'Posting to chat needs an announcement with a message.');
    }
    const adminUid = request.auth.uid;
    const adminName = (callerDoc.data()?.displayName as string) || 'Site Support';

    let sent = 0;
    let skipped = 0;
    let chatted = 0;
    const announcedTo = new Set<string>();

    const resend = new Resend(resendApiKey.value());

    for (const recipient of recipients) {
      let email: string | undefined;
      let firstName = 'there';
      let businessName = '';
      // The person's account, when there is one. Chat can only reach people with an account.
      let account: { uid: string; name: string } | undefined;

      try {
        if (recipient.type === 'user') {
          const userDoc = await db.collection('users').doc(recipient.uid).get();
          if (!userDoc.exists) {
            console.log(`[adminSendEmail] Skipping user ${recipient.uid}: doc not found`);
            skipped++;
            continue;
          }
          const userData = userDoc.data()!;
          email = resolveEmail(userData) ?? undefined;
          const displayName = (userData.displayName as string) || '';
          firstName = displayName.split(' ')[0] || 'there';
          businessName = displayName;
          account = { uid: recipient.uid, name: displayName || 'User' };
        } else if (recipient.type === 'farm') {
          const farmDoc = await db.collection('directory_members').doc(recipient.slug).get();
          if (!farmDoc.exists) {
            console.log(`[adminSendEmail] Skipping farm ${recipient.slug}: doc not found`);
            skipped++;
            continue;
          }
          const farmData = farmDoc.data()!;
          businessName = farmData.profile?.businessName || recipient.slug;
          firstName = businessName.split(' ')[0] || 'there';

          const ownerUid = farmData.account?.ownerUid as string | null;
          if (ownerUid) {
            const ownerDoc = await db.collection('users').doc(ownerUid).get();
            if (ownerDoc.exists) {
              const ownerData = ownerDoc.data()!;
              email = resolveEmail(ownerData) ?? undefined;
              const displayName = (ownerData.displayName as string) || '';
              firstName = displayName.split(' ')[0] || firstName;
              account = { uid: ownerUid, name: displayName || 'User' };
            }
          }
          // Fall back to contactEmail if no owner email
          if (!email) {
            email = farmData.profile?.contactEmail as string | undefined;
          }
        }

        if (template === 'announcement') {
          if (isRepeatRecipient(announcedTo, account?.uid, email)) {
            console.log(`[adminSendEmail] Already sent this announcement to the same person`, recipient);
            continue;
          }

          let emailed = false;
          if (email) {
            try {
              await sendAnnouncementEmail(email, {
                firstName,
                businessName,
                subject,
                customBody: customBodyHtml || '',
              }, resend);
              emailed = true;
            } catch (err) {
              console.error(`[adminSendEmail] Announcement email failed`, { recipient, err });
            }
          }
          if (emailed) sent++;
          else skipped++;

          if (chatText && account) {
            try {
              await postAnnouncementToSupportThread(db, {
                recipientUid: account.uid,
                recipientName: account.name,
                adminUid,
                adminName,
                text: chatText,
                emailed,
              });
              chatted++;
            } catch (err) {
              console.error(`[adminSendEmail] Announcement chat failed`, { recipient, err });
            }
          }
          continue;
        }

        if (!email) {
          console.log(`[adminSendEmail] Skipping recipient: no email resolved`, recipient);
          skipped++;
          continue;
        }

        const farmSlug = recipient.type === 'farm' ? recipient.slug : '';

        if (template === 'welcome') {
          await sendWelcomeEmail(email, firstName, resend);
        } else if (template === 'claim-reminder') {
          await sendClaimReminderEmail(email, { firstName, businessName, slug: farmSlug }, resend);
        } else if (template === 'verification-nudge') {
          await sendVerificationNudgeEmail(email, { firstName, businessName, slug: farmSlug }, resend);
        }

        console.log(`[adminSendEmail] Sent ${template} to ${email}`);
        sent++;
      } catch (err) {
        console.error(`[adminSendEmail] Failed to send to recipient`, { recipient, err });
        skipped++;
      }
    }

    return { sent, skipped, chatted };
  }
);

// Admin callable: record a membership payment, comp or remove a farm's verification, or
// undo the latest entry. A payment can also thank the owner by email and support chat.
export const updateMembership = onCall(
  { secrets: [resendApiKey], enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Must be signed in.');
    const callerDoc = await db.collection('users').doc(request.auth.uid).get();
    if (callerDoc.data()?.isAdmin !== true) throw new HttpsError('permission-denied', 'Admin access required.');
    const adminUid = request.auth.uid;
    const data = request.data as MembershipRequest;
    const { applied } = await updateMembershipRecord(db, data, adminUid);
    // Only when newly saved, so a double click or a retry can't thank them twice.
    if (!applied || data.action !== 'payment' || data.thankYou !== true) return { applied };
    const thankYou = await sendPaymentThankYou(
      db,
      { slug: data.slug, entryId: data.entryId, adminUid },
      // Created in here so a bad key counts as a failed email, not a failed payment.
      async (to, message) => sendMembershipEmail(to, message, new Resend(resendApiKey.value()))
    );
    return { applied, thankYou };
  }
);

// Callable: what a farm's owner may see of its membership. Owners can't read memberships/{slug}
// directly because it also holds private admin notes.
export const getMemberships = onCall(
  { enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Must be signed in.');
    return getMembershipSummaries(db, request.data?.slugs, request.auth.uid);
  }
);

// Callable: everything a member does with their saved hen. The browser says what they did, and this
// decides what happens and answers with the whole flock. See src/shared-flock.ts for the rules.
export const tendFlock = onCall(
  { secrets: [resendApiKey], enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 10 },
  async (request) => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Must be signed in.');
    const answer = await tendFlockFor(db, request.auth.uid, request.data);
    // Names are public from here on, so an admin should see a new one. Only the first time she joins.
    if (answer.events.some(event => event.type === 'joined' && event.first)) {
      const hen = answer.flock && mainHen(answer.flock);
      try {
        if (hen) {
          await sendAdminBoardHenEmail(
            'admin@ctchickens.com', { owner: answer.flock!.board.owner ?? 'A member', henName: hen[1].name, breed: breedOf(hen[1].breed).name }, new Resend(resendApiKey.value())
          );
        }
      } catch (err) {
        console.error('[tendFlock] Failed to email the admin about a new hen on the board', err);
      }
    }
    return answer;
  }
);

// Admin callable: take a hen off the leaderboard and keep her off.
export const hideHen = onCall(
  { enforceAppCheck: ENFORCE_APP_CHECK, maxInstances: 2 },
  async (request) => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Must be signed in.');
    const callerDoc = await db.collection('users').doc(request.auth.uid).get();
    if (callerDoc.data()?.isAdmin !== true) throw new HttpsError('permission-denied', 'Admin access required.');
    return hideHenOnBoard(db, request.data);
  }
);

// Sets or clears a user's local notification email.
// Empty string → clears both pendingLocalEmail and localEmail.
// Valid email → writes pendingLocalEmail and sends a verification email.
export const setLocalEmail = onCall(
  { secrets: [resendApiKey, hmacSecret], enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Must be signed in.');
    }

    const { email } = request.data as { email: string };

    if (email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new HttpsError('invalid-argument', 'Invalid email address.');
    }

    const uid = request.auth.uid;
    const userRef = db.collection('users').doc(uid);

    await healUserProfileIfRequired(uid);

    if (!email) {
      await userRef.update({
        pendingLocalEmail: FieldValue.delete(),
        localEmail: FieldValue.delete(),
      });
      console.log(`localEmail cleared for uid ${uid}`);
      return { ok: true, action: 'cleared' };
    }

    const userDoc = await userRef.get();
    const firstName = (userDoc.data()?.displayName as string || '').split(' ')[0] || 'there';

    const ts = String(Date.now());
    const token = crypto
      .createHmac('sha256', hmacSecret.value())
      .update(`${uid}:${email}:${ts}`)
      .digest('hex');

    // After the "#", so the email address and token never reach server logs.
    const verifyUrl = siteLink(`/verify-email#uid=${uid}&email=${encodeURIComponent(email)}&ts=${ts}&token=${token}`);

    await userRef.update({ pendingLocalEmail: email });

    const resend = new Resend(resendApiKey.value());
    await sendVerificationEmail(email, { firstName, verifyUrl }, resend);
    console.log(`Verification email sent to ${email} for uid ${uid}`);

    return { ok: true, action: 'verification_sent' };
  }
);

async function notifyLocalEmailUpdated(
  uid: string,
  newEmail: string,
  userData: FirebaseFirestore.DocumentData | undefined
): Promise<void> {
  try {
    const firstName = (userData?.displayName as string | undefined)?.split(' ')[0] || 'there';
    const resend = new Resend(resendApiKey.value());

    await sendLocalEmailSetNotification(newEmail, { firstName, localEmail: newEmail }, resend);

    const oldLocalEmail = userData?.localEmail as string | undefined;
    const authUser = await getAuth().getUser(uid);
    const previousEmail = oldLocalEmail || authUser.email;
    if (previousEmail && previousEmail !== newEmail) {
      await sendLocalEmailSetNotification(previousEmail, { firstName, localEmail: newEmail }, resend);
    }
  } catch (err) {
    console.error('Failed to send localEmail set notification:', err);
  }
}

// Verifies the token from the email link and marks localEmailVerified = true.
// Does NOT require auth — uid comes from the URL params.
export const verifyLocalEmail = onCall(
  { secrets: [hmacSecret, resendApiKey], enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    const { uid, email, ts, token } = request.data as {
      uid: string;
      email: string;
      ts: string;
      token: string;
    };

    if (!uid || !email || !ts || !token) {
      throw new HttpsError('invalid-argument', 'uid, email, ts, and token are all required.');
    }

    const tsNum = parseInt(ts, 10);
    if (!Number.isFinite(tsNum) || tsNum <= 0 || Date.now() - tsNum > 3_600_000) {
      throw new HttpsError('deadline-exceeded', 'Verification link has expired. Please request a new one.');
    }

    // Re-derive and constant-time compare
    const expected = crypto
      .createHmac('sha256', hmacSecret.value())
      .update(`${uid}:${email}:${ts}`)
      .digest('hex');

    const expectedBuf = Buffer.from(expected);
    const providedBuf = Buffer.from(token);
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      throw new HttpsError('unauthenticated', 'Invalid or tampered verification token.');
    }

    // Confirm the email matches what we stored
    const userRef = db.collection('users').doc(uid);
    const userSnap = await userRef.get();
    if (!userSnap.exists) {
      throw new HttpsError('not-found', 'User not found.');
    }

    const pending = userSnap.data()?.pendingLocalEmail as string | undefined;
    if (pending !== email) {
      throw new HttpsError('failed-precondition', 'Email address does not match the pending verification.');
    }

    await userRef.update({ localEmail: email, pendingLocalEmail: FieldValue.delete() });
    console.log(`localEmail verified for uid ${uid}: ${email}`);

    await notifyLocalEmailUpdated(uid, email, userSnap.data());

    return { ok: true };
  }
);

// Fires when a directory_members doc is updated. Detects the moment a claim is approved
// by checking if ownerUid just changed from null/missing to a real UID, then emails the
// new owner. Ignores all other updates (profile edits, status changes, etc.).
export const onDirectoryMemberUpdated = onDocumentUpdated(
  { document: 'directory_members/{slug}', secrets: [resendApiKey] },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;

    const ownerBefore = before.account?.ownerUid as string | null | undefined;
    const ownerAfter = after.account?.ownerUid as string | null | undefined;

    // Only proceed if this update is a claim approval: null → real UID
    if (ownerBefore || !ownerAfter) return;

    const slug = event.params.slug;
    const businessName = (after.profile?.businessName as string) || slug;
    const profileUrl = siteLink(`/directory/${slug}`);
    const editUrl = siteLink(`/directory/${slug}/edit`);

    let ownerEmail: string | null = null;
    let firstName = 'there';
    try {
      const ownerDoc = await db.collection('users').doc(ownerAfter).get();
      if (ownerDoc.exists) {
        ownerEmail = resolveEmail(ownerDoc.data()!);
        firstName = (ownerDoc.data()?.displayName as string || '').split(' ')[0] || firstName;
      }
    } catch (err) {
      console.error('[onDirectoryMemberUpdated] Failed to fetch new owner doc', { ownerAfter, err });
    }

    if (!ownerEmail) {
      console.log(`[onDirectoryMemberUpdated] No email for new owner ${ownerAfter}, skipping claim approval email`);
      return;
    }

    const resend = new Resend(resendApiKey.value());
    try {
      await sendClaimApprovedEmail(ownerEmail, { firstName, businessName, profileUrl, editUrl }, resend);
      console.log(`[onDirectoryMemberUpdated] Claim approved email sent to ${ownerEmail} for slug ${slug}`);
    } catch (err) {
      console.error('[onDirectoryMemberUpdated] Failed to send claim approved email', { ownerEmail, slug, err });
    }
  }
);

// Sends email notifications when an inquiry_thread is created for the first time.
// onDocumentCreated fires exactly once per document, so this naturally handles "first contact only".
//
// inquiry type  → email buyer + email seller (or admins if listing is unclaimed)
// support type  → email the user + email admin@ctchickens.com
export const onInquiryThreadCreated = onDocumentCreated(
  { document: 'inquiry_threads/{threadId}', secrets: [resendApiKey] },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;

    // An announcement opened this thread; the emails below assume the member did.
    if (data.startedByAdmin) return;

    const threadId = event.params.threadId;
    const type = data.type as string | undefined;
    const userUid = data.userUid as string;
    const userName = (data.userName as string) || '';
    const inboxUrl = siteLink(`/inbox/${threadId}`);
    const resend = new Resend(resendApiKey.value());

    if (type === 'support') {
      const senderName = formatDisplayName(userName);

      // Look up user's email and first name
      let userEmail: string | null = null;
      let firstName = userName.split(' ')[0] || 'there';
      try {
        const userDoc = await db.collection('users').doc(userUid).get();
        if (userDoc.exists) {
          userEmail = resolveEmail(userDoc.data()!);
          firstName = (userDoc.data()?.displayName as string || userName).split(' ')[0] || firstName;
        }
      } catch (err) {
        console.error('[onInquiryThreadCreated] Failed to fetch user doc for support thread', { userUid, err });
      }

      if (userEmail) {
        try {
          await sendSupportThreadUserEmail(userEmail, { firstName, inboxUrl }, resend);
          console.log(`[onInquiryThreadCreated] Support user email sent to ${userEmail}`);
        } catch (err) {
          console.error('[onInquiryThreadCreated] Failed to send support user email', { userEmail, err });
        }
      } else {
        console.log(`[onInquiryThreadCreated] No email for support user ${userUid}, skipping user notification`);
      }

      try {
        await sendSupportThreadAdminEmail(
          'admin@ctchickens.com',
          { senderName, inboxUrl, adminInboxUrl: siteLink('/admin/inbox') },
          resend
        );
        console.log(`[onInquiryThreadCreated] Support admin email sent for thread ${threadId}`);
      } catch (err) {
        console.error('[onInquiryThreadCreated] Failed to send support admin email', { threadId, err });
      }

    } else if (type === 'inquiry') {
      const breederName = data.breederName as string;
      const participants = data.participants as string[];
      const senderName = formatDisplayName(userName);

      // Email the buyer
      let buyerEmail: string | null = null;
      let buyerFirstName = userName.split(' ')[0] || 'there';
      try {
        const buyerDoc = await db.collection('users').doc(userUid).get();
        if (buyerDoc.exists) {
          buyerEmail = resolveEmail(buyerDoc.data()!);
          buyerFirstName = (buyerDoc.data()?.displayName as string || userName).split(' ')[0] || buyerFirstName;
        }
      } catch (err) {
        console.error('[onInquiryThreadCreated] Failed to fetch buyer doc', { userUid, err });
      }

      if (buyerEmail) {
        try {
          await sendInquiryBuyerEmail(buyerEmail, { firstName: buyerFirstName, breederName, inboxUrl }, resend);
          console.log(`[onInquiryThreadCreated] Inquiry buyer email sent to ${buyerEmail}`);
        } catch (err) {
          console.error('[onInquiryThreadCreated] Failed to send inquiry buyer email', { buyerEmail, err });
        }
      } else {
        console.log(`[onInquiryThreadCreated] No email for buyer ${userUid}, skipping buyer notification`);
      }

      // Determine if listing is claimed by inspecting participants.
      // InquiryModal sets participants to [userUid, ownerUid || 'admin'], so any non-buyer
      // participant that isn't the literal string 'admin' is the real owner UID.
      const sellerUid = participants.find(p => p !== userUid && p !== 'admin') ?? null;

      if (sellerUid) {
        // Claimed — email the seller
        let sellerEmail: string | null = null;
        try {
          const sellerDoc = await db.collection('users').doc(sellerUid).get();
          if (sellerDoc.exists) {
            sellerEmail = resolveEmail(sellerDoc.data()!);
          }
        } catch (err) {
          console.error('[onInquiryThreadCreated] Failed to fetch seller doc', { sellerUid, err });
        }

        if (sellerEmail) {
          try {
            await sendInquirySellerEmail(sellerEmail, { senderName, breederName, inboxUrl }, resend);
            console.log(`[onInquiryThreadCreated] Inquiry seller email sent to ${sellerEmail}`);
          } catch (err) {
            console.error('[onInquiryThreadCreated] Failed to send inquiry seller email', { sellerEmail, err });
          }
        } else {
          console.log(`[onInquiryThreadCreated] No email for seller ${sellerUid}, skipping seller notification`);
        }
      } else {
        // Unclaimed listing — notify admins and the farm's contact email if one exists
        const recipients: string[] = ['admin@ctchickens.com'];
        try {
          const listingDoc = await db.collection('directory_members').doc(data.breederSlug as string).get();
          const contactEmail = listingDoc.data()?.profile?.contactEmail as string | undefined;
          if (contactEmail && contactEmail !== 'admin@ctchickens.com') {
            recipients.push(contactEmail);
          }
        } catch (err) {
          console.error('[onInquiryThreadCreated] Failed to fetch listing contact email', { threadId, err });
        }

        for (const to of recipients) {
          try {
            await sendInquiryAdminUnclaimedEmail(to, { senderName, breederName, inboxUrl }, resend);
            console.log(`[onInquiryThreadCreated] Unclaimed listing email sent to ${to} for thread ${threadId}`);
          } catch (err) {
            console.error('[onInquiryThreadCreated] Failed to send unclaimed email', { to, threadId, err });
          }
        }
      }
    } else if (type === 'peer') {
      const participants = data.participants as string[];
      const initiatorUid = data.userUid as string;
      const targetUid = participants.find((p: string) => p !== initiatorUid);
      if (!targetUid) return;

      const peerParticipantNames = data.peerParticipantNames as Record<string, string> | undefined;
      const senderName = peerParticipantNames?.[initiatorUid] || 'Someone';

      let classifiedLabel = 'a classified';
      const classifiedId = data.classifiedId as string | null;
      if (classifiedId) {
        try {
          const snap = await db.collection('classifieds').doc(classifiedId).get();
          const classifiedTitle = snap.data()?.title as string | undefined;
          if (classifiedTitle) classifiedLabel = classifiedTitle.length > 64 ? classifiedTitle.substring(0, 61) + '...' : classifiedTitle;
        } catch (err) {
          console.error('[onInquiryThreadCreated] Failed to fetch classified for peer email', err);
        }
      }

      try {
        const targetDoc = await db.collection('users').doc(targetUid).get();
        const targetEmail = targetDoc.exists ? resolveEmail(targetDoc.data()!) : null;
        if (targetEmail) {
          const resend = new Resend(resendApiKey.value());
          await sendInquirySellerEmail(targetEmail, { senderName, breederName: classifiedLabel, inboxUrl }, resend);
          console.log(`[onInquiryThreadCreated] Peer notification sent to ${targetEmail}`);
        }
      } catch (err) {
        console.error('[onInquiryThreadCreated] Failed to send peer notification email', err);
      }
    } else {
      console.log(`[onInquiryThreadCreated] Unknown thread type "${type}" for ${threadId}, skipping`);
    }
  }
);

// Emails admins when a new draft_classified is submitted for review.
export const onDraftClassifiedCreated = onDocumentCreated(
  { document: 'draft_classifieds/{docId}', secrets: [resendApiKey] },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;

    const docId = event.params.docId;
    const ownerUid = data.owner_uid as string | undefined;
    if (!ownerUid) {
      console.error('[onDraftClassifiedCreated] Missing owner_uid', { docId });
      return;
    }

    const userSnap = await healUserProfileIfRequired(ownerUid);
    const ownerName = (userSnap?.data()?.displayName as string) || (data.display_name as string) || 'Unknown';
    const category = (data.category as string) || 'unknown';
    const location = (data.location as string) || 'Unknown';
    const title = (data.title as string) || '';
    const description = (data.description as string) || '';
    const reviewUrl = siteLink(`/classified/${docId}`);

    const resend = new Resend(resendApiKey.value());
    
    // 1. Notify Admin
    try {
      await sendClassifiedSubmittedAdminEmail(
        'admin@ctchickens.com',
        { ownerName, category: CATEGORY_LABELS[category] || category, location, title, description, reviewUrl },
        resend
      );
      console.log(`[onDraftClassifiedCreated] Admin review email sent for ${docId}`);
    } catch (err) {
      console.error('[onDraftClassifiedCreated] Failed to send admin email', { docId, err });
    }

    // 2. Notify User
    const userEmail = userSnap ? resolveEmail(userSnap.data()!) : null;
    if (userEmail) {
      try {
        const firstName = ownerName.split(' ')[0] || 'there';
        await sendClassifiedSubmittedUserEmail(
          userEmail,
          { firstName, category: CATEGORY_LABELS[category] || category, location, title, description },
          resend
        );
        console.log(`[onDraftClassifiedCreated] User confirmation email sent to ${userEmail} for ${docId}`);
      } catch (err) {
        console.error('[onDraftClassifiedCreated] Failed to send user confirmation email', { userEmail, docId, err });
      }
    }
  }
);

// Fires when admin creates a draft_classified_history doc with status='approved' or 'rejected'.
// Handles publishing or notifying the user of rejection.
export const onDraftClassifiedReviewAction = onDocumentCreated(
  { document: 'draft_classified_history/{historyId}', secrets: [resendApiKey] },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;

    const historyId = event.params.historyId;
    const status = data.draft_meta?.status;
    const ownerUid = data.draft_meta?.owner_uid as string | undefined;

    if (!ownerUid) {
      console.error('[onDraftClassifiedReviewAction] Missing owner_uid in history doc', { historyId });
      return;
    }

    const snapshot = data.snapshot as Record<string, any>;
    const category = (snapshot?.category as string) || 'iso';
    const resend = new Resend(resendApiKey.value());

    if (status === 'approved') {
      // Determine max_renewals based on verified farm ownership
      let maxRenewals = 1;
      try {
        const verifiedFarmsSnap = await db.collection('directory_members')
          .where('account.ownerUid', '==', ownerUid)
          .where('account.isVerified', '==', true)
          .limit(1)
          .get();
        if (!verifiedFarmsSnap.empty) maxRenewals = 3;
      } catch (err) {
        console.error('[onDraftClassifiedReviewAction] Failed to query verified farms', { ownerUid, err });
      }

      const expiresAt = Timestamp.fromDate(new Date(Date.now() + CLASSIFIED_DURATION_DAYS * 24 * 60 * 60 * 1000));

      // Write to classifieds
      try {
        await db.collection('classifieds').doc(historyId).set({
          ...snapshot,
          owner_uid: ownerUid,
          status: 'active',
          expires_at: expiresAt,
          renewal_count: 0,
          max_renewals: maxRenewals,
          expiry_warning_sent: false,
        });
      } catch (err) {
        console.error('[onDraftClassifiedReviewAction] Failed to write classifieds doc', { historyId, err });
        return;
      }

      // Delete draft
      try {
        await db.collection('draft_classifieds').doc(historyId).delete();
      } catch (err) {
        console.error('[onDraftClassifiedReviewAction] Failed to delete draft', { historyId, err });
      }

      // Track approval count on user doc
      try {
        await db.collection('users').doc(ownerUid).set(
          { approvedClassifiedsCount: FieldValue.increment(1) },
          { mergeFields: ['approvedClassifiedsCount'] }
        );
      } catch (err) {
        console.error('[onDraftClassifiedReviewAction] Failed to increment approvedClassifiedsCount', { ownerUid, err });
      }

      // Email owner approval
      try {
        const userDoc = await db.collection('users').doc(ownerUid).get();
        if (!userDoc.exists) return;
        const userEmail = resolveEmail(userDoc.data()!);
        if (!userEmail) return;
        const firstName = (userDoc.data()?.displayName as string || '').split(' ')[0] || 'there';
        const classifiedUrl = siteLink(`/classified/${historyId}`);
        const expiresAtStr = expiresAt.toDate().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
        const title = snapshot?.title as string | undefined;
        await sendClassifiedApprovedEmail(userEmail, {
          firstName,
          categoryLabel: CATEGORY_LABELS[category] || category,
          expiresAt: expiresAtStr,
          maxRenewals,
          classifiedUrl,
          title,
        }, resend);
        console.log(`[onDraftClassifiedReviewAction] Approval email sent to ${userEmail}`);
      } catch (err) {
        console.error('[onDraftClassifiedReviewAction] Failed to send approval email', { historyId, err });
      }
    } else if (status === 'rejected') {
      // Track rejection count on user doc
      try {
        await db.collection('users').doc(ownerUid).set(
          { rejectedClassifiedsCount: FieldValue.increment(1) },
          { mergeFields: ['rejectedClassifiedsCount'] }
        );
      } catch (err) {
        console.error('[onDraftClassifiedReviewAction] Failed to increment rejectedClassifiedsCount', { ownerUid, err });
      }

      // Email owner rejection
      try {
        const userDoc = await db.collection('users').doc(ownerUid).get();
        if (!userDoc.exists) return;
        const userEmail = resolveEmail(userDoc.data()!);
        if (!userEmail) return;
        const firstName = (userDoc.data()?.displayName as string || '').split(' ')[0] || 'there';
        const title = snapshot?.title as string | undefined;
        await sendClassifiedRejectedEmail(userEmail, {
          firstName,
          categoryLabel: CATEGORY_LABELS[category] || category,
          title,
        }, resend);
        console.log(`[onDraftClassifiedReviewAction] Rejection email sent to ${userEmail}`);
      } catch (err) {
        console.error('[onDraftClassifiedReviewAction] Failed to send rejection email', { historyId, err });
      }
    }
  }
);

// Fires when an action doc is written to classifieds/{classifiedId}/actions/{actionId}.
// Handles 'renew' (extends expiry) and 'discard' (marks as discarded).
export const onClassifiedAction = onDocumentCreated(
  { document: 'classifieds/{classifiedId}/actions/{actionId}', secrets: [resendApiKey] },
  async (event) => {
    const data = event.data?.data();
    if (!data) return;

    const { classifiedId } = event.params;
    const action = data.action as string;
    const actionOwnerUid = data.owner_uid as string;

    const classifiedRef = db.collection('classifieds').doc(classifiedId);
    const classifiedSnap = await classifiedRef.get();
    if (!classifiedSnap.exists) {
      console.error('[onClassifiedAction] Classified not found', { classifiedId });
      return;
    }

    const classified = classifiedSnap.data()!;
    let isAllowed = classified.owner_uid === actionOwnerUid;

    // Allow admins to perform actions on any classified
    if (!isAllowed) {
      const actorDoc = await db.collection('users').doc(actionOwnerUid).get();
      if (actorDoc.data()?.isAdmin === true) {
        isAllowed = true;
      }
    }

    if (!isAllowed) {
      console.error('[onClassifiedAction] Permission denied', { classifiedId, actionOwnerUid });
      return;
    }

    if (action === 'discard') {
      await classifiedRef.update({ status: 'discarded' });
      console.log(`[onClassifiedAction] Classified ${classifiedId} discarded by ${actionOwnerUid}`);

      // Notify the original owner
      try {
        const resend = new Resend(resendApiKey.value());
        const ownerDoc = await db.collection('users').doc(classified.owner_uid).get();
        if (ownerDoc.exists) {
          const ownerEmail = resolveEmail(ownerDoc.data()!);
          if (ownerEmail) {
            const firstName = (ownerDoc.data()?.displayName as string || '').split(' ')[0] || 'there';
            const category = (classified.category as string) || 'iso';
            await sendClassifiedClosedEmail(ownerEmail, {
              firstName,
              categoryLabel: CATEGORY_LABELS[category] || category,
              title: classified.title,
            }, resend);
            console.log(`[onClassifiedAction] Closure email sent to ${ownerEmail} for ${classifiedId}`);
          }
        }
      } catch (err) {
        console.error('[onClassifiedAction] Failed to send closure email', { classifiedId, err });
      }
      return;
    }

    if (action === 'renew') {
      const renewalCount = (classified.renewal_count as number) || 0;
      const maxRenewals = (classified.max_renewals as number) || 1;
      if (renewalCount >= maxRenewals) {
        console.log(`[onClassifiedAction] Renewal limit reached for ${classifiedId}`);
        return;
      }

      const expiresAt = (classified.expires_at as Timestamp).toDate();
      const now = new Date();
      const msUntilExpiry = expiresAt.getTime() - now.getTime();
      const renewalWindowMs = CLASSIFIED_RENEWAL_WINDOW_DAYS * 24 * 60 * 60 * 1000;

      if (msUntilExpiry > renewalWindowMs || classified.status !== 'active') {
        console.log(`[onClassifiedAction] Renewal not yet allowed for ${classifiedId} (${Math.round(msUntilExpiry / 86400000)}d remaining)`);
        return;
      }

      const newExpiresAt = Timestamp.fromDate(new Date(expiresAt.getTime() + CLASSIFIED_DURATION_DAYS * 24 * 60 * 60 * 1000));
      await classifiedRef.update({
        expires_at: newExpiresAt,
        renewal_count: FieldValue.increment(1),
        expiry_warning_sent: false,
      });
      console.log(`[onClassifiedAction] Classified ${classifiedId} renewed (${renewalCount + 1}/${maxRenewals})`);

      try {
        const resend = new Resend(resendApiKey.value());
        const userDoc = await db.collection('users').doc(actionOwnerUid).get();
        if (userDoc.exists) {
          const userEmail = resolveEmail(userDoc.data()!);
          if (userEmail) {
            const firstName = (userDoc.data()?.displayName as string || '').split(' ')[0] || 'there';
            const category = (classified.category as string) || 'iso';
            const newExpiresAtStr = newExpiresAt.toDate().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
            await sendClassifiedRenewedEmail(userEmail, {
              firstName,
              categoryLabel: CATEGORY_LABELS[category] || category,
              newExpiresAt: newExpiresAtStr,
              renewalsRemaining: maxRenewals - (renewalCount + 1),
              classifiedUrl: siteLink(`/classified/${classifiedId}`),
              title: classified.title,
            }, resend);
            console.log(`[onClassifiedAction] Renewal email sent to ${userEmail} for ${classifiedId}`);
          }
        }
      } catch (err) {
        console.error('[onClassifiedAction] Failed to send renewal email', { classifiedId, err });
      }
    }
  }
);

// Callable: clone an expired classified directly to a new active listing.
// Validates ownership, checks tier capacity (active + pending), and batch-writes atomically.
export const cloneExpiredClassified = onCall(
  { secrets: [resendApiKey], enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Must be logged in.');
    const uid = request.auth.uid;
    const { classifiedId } = request.data as { classifiedId: string };
    if (!classifiedId) throw new HttpsError('invalid-argument', 'classifiedId is required.');

    const sourceRef = db.collection('classifieds').doc(classifiedId);
    const sourceSnap = await sourceRef.get();
    if (!sourceSnap.exists) throw new HttpsError('not-found', 'Listing not found.');
    const source = sourceSnap.data()!;

    if (source.owner_uid !== uid) throw new HttpsError('permission-denied', 'Not your listing.');
    if (source.status !== 'expired') throw new HttpsError('failed-precondition', 'Only expired listings can be cloned.');
    if (source.cloned_to) throw new HttpsError('failed-precondition', 'This listing has already been cloned.');

    // Determine tier (reuse verified farm check)
    const verifiedFarmsSnap = await db.collection('directory_members')
      .where('account.ownerUid', '==', uid)
      .where('account.isVerified', '==', true)
      .limit(1)
      .get();
    const isPremium = !verifiedFarmsSnap.empty;
    const tierLimit = isPremium ? 10 : 2;
    const maxRenewals = isPremium ? 3 : 1;

    // Count active + pending slots to prevent jumping the queue
    const [activeSnap, pendingSnap] = await Promise.all([
      db.collection('classifieds').where('owner_uid', '==', uid).where('status', '==', 'active').get(),
      db.collection('draft_classifieds').where('owner_uid', '==', uid).get(),
    ]);
    if (activeSnap.size + pendingSnap.size >= tierLimit) {
      throw new HttpsError(
        'resource-exhausted',
        `You've reached your limit of ${tierLimit} listings. Get verified to unlock more.`
      );
    }

    const expiresAt = Timestamp.fromDate(new Date(Date.now() + CLASSIFIED_DURATION_DAYS * 24 * 60 * 60 * 1000));
    const newRef = db.collection('classifieds').doc();

    const newData: Record<string, any> = {
      owner_uid: source.owner_uid,
      display_name: source.display_name,
      location: source.location,
      title: source.title,
      description: source.description,
      category: source.category,
      status: 'active',
      expires_at: expiresAt,
      renewal_count: 0,
      max_renewals: maxRenewals,
      created_at: FieldValue.serverTimestamp(),
      expiry_warning_sent: false,
      cloned_from: classifiedId,
    };
    if (source.price) newData.price = source.price;
    if (source.image_url) newData.image_url = source.image_url;

    const batch = db.batch();
    batch.set(newRef, newData);
    batch.update(sourceRef, { cloned_to: newRef.id });
    await batch.commit();

    console.log(`[cloneExpiredClassified] uid=${uid} cloned ${classifiedId} → ${newRef.id}`);

    // Send "your repost is live" email
    try {
      const resend = new Resend(resendApiKey.value());
      const userDoc = await db.collection('users').doc(uid).get();
      if (userDoc.exists) {
        const userEmail = resolveEmail(userDoc.data()!);
        if (userEmail) {
          const firstName = (userDoc.data()?.displayName as string || '').split(' ')[0] || 'there';
          const expiresAtStr = expiresAt.toDate().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
          const classifiedUrl = siteLink(`/classified/${newRef.id}`);
          await sendClassifiedApprovedEmail(userEmail, {
            firstName,
            categoryLabel: CATEGORY_LABELS[source.category] || source.category,
            expiresAt: expiresAtStr,
            maxRenewals,
            classifiedUrl,
            title: source.title,
          }, resend);
        }
      }
    } catch (err) {
      console.error('[cloneExpiredClassified] Failed to send repost email', err);
    }

    return { newClassifiedId: newRef.id };
  }
);

// Callable: find or create a peer-to-peer inquiry thread between two users.
// Runs server-side so it can read both users' display names (client rules forbid cross-user reads).
export const initiatePeerThread = onCall(
  { secrets: [resendApiKey], enforceAppCheck: ENFORCE_APP_CHECK },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError('unauthenticated', 'Must be signed in.');
    }

    const { targetUid, senderFarmSlug, classifiedId } = request.data as { targetUid: string; senderFarmSlug?: string; classifiedId?: string };

    if (!targetUid || typeof targetUid !== 'string') {
      throw new HttpsError('invalid-argument', 'targetUid is required.');
    }

    const callerUid = request.auth.uid;

    if (callerUid === targetUid) {
      throw new HttpsError('invalid-argument', 'Cannot start a thread with yourself.');
    }

    await healUserProfileIfRequired(callerUid);

    const [callerDoc, targetDoc] = await Promise.all([
      db.collection('users').doc(callerUid).get(),
      db.collection('users').doc(targetUid).get(),
    ]);

    if (!targetDoc.exists) {
      throw new HttpsError('not-found', 'Target user not found.');
    }

    let callerName: string = formatDisplayName((callerDoc.data()?.displayName as string) || 'User');

    if (senderFarmSlug) {
      const farmDoc = await db.collection('directory_members').doc(senderFarmSlug).get();
      if (!farmDoc.exists || farmDoc.data()?.account?.ownerUid !== callerUid) {
        throw new HttpsError('permission-denied', 'You do not own this farm.');
      }
      callerName = (farmDoc.data()?.profile?.businessName as string) || senderFarmSlug;
    }

    const targetName = formatDisplayName((targetDoc.data()?.displayName as string) || 'User');
    // Farm threads are distinct from personal threads — include the slug so
    // "send as myself" and "send as Farm A" never collapse into the same thread.
    const peerKey = senderFarmSlug
      ? `${[callerUid, targetUid].sort().join('_')}_farm_${senderFarmSlug}`
      : [callerUid, targetUid].sort().join('_');

    const existing = await db.collection('inquiry_threads')
      .where('peerKey', '==', peerKey)
      .limit(1)
      .get();

    if (!existing.empty) {
      const threadId = existing.docs[0].id;
      if (classifiedId) {
        const threadRef = db.collection('inquiry_threads').doc(threadId);
        let linkLabel = 'View listing';
        try {
          const snap = await db.collection('classifieds').doc(classifiedId).get();
          const classifiedTitle = snap.data()?.title as string | undefined;
          if (classifiedTitle) linkLabel = classifiedTitle.length > 64 ? classifiedTitle.substring(0, 61) + '...' : classifiedTitle;
        } catch (e) { /* fall back */ }
        const messageText = `I'm messaging you about your classified: [${linkLabel}](${siteLink(`/classified/${classifiedId}`)})`;
        await db.runTransaction(async (tx) => {
          const threadSnap = await tx.get(threadRef);
          const currentUnread = threadSnap.data()?.unreadCount?.[targetUid] || 0;
          const threadUpdate: Record<string, any> = {
            lastMessage: messageText.substring(0, 80),
            updatedAt: FieldValue.serverTimestamp(),
            [`unreadCount.${targetUid}`]: currentUnread + 1,
          };
          // Keep the sender identity on the thread in sync with the chosen farm slug.
          // Without this, a caller who previously messaged as themselves but now messages
          // as a farm would still appear under their personal name in peerParticipantNames.
          if (senderFarmSlug) {
            threadUpdate[`peerParticipantNames.${callerUid}`] = callerName;
            threadUpdate.senderFarmSlug = senderFarmSlug;
          }
          tx.update(threadRef, threadUpdate);
          tx.set(threadRef.collection('messages').doc(), {
            senderUid: callerUid,
            senderName: callerName,
            text: messageText,
            createdAt: FieldValue.serverTimestamp(),
            read: false,
          });
        });
      }
      return { threadId };
    }

    let classifiedTitle = 'View listing';
    if (classifiedId) {
      try {
        const classifiedSnap = await db.collection('classifieds').doc(classifiedId).get();
        const fetchedTitle = classifiedSnap.data()?.title as string | undefined;
        if (fetchedTitle) classifiedTitle = fetchedTitle.length > 64 ? fetchedTitle.substring(0, 61) + '...' : fetchedTitle;
      } catch (e) {
        // fall back to generic title
      }
    }

    const firstMessageText = classifiedId
      ? `I'm messaging you about your classified: [${classifiedTitle}](${siteLink(`/classified/${classifiedId}`)})`
      : `${callerName} started a conversation with you.`;

    const threadRef = db.collection('inquiry_threads').doc();
    await db.runTransaction(async (tx) => {
      tx.set(threadRef, {
        type: 'peer',
        peerKey,
        participants: [callerUid, targetUid],
        userUid: callerUid,
        senderFarmSlug: senderFarmSlug || null,
        peerParticipantNames: {
          [callerUid]: callerName,
          [targetUid]: targetName,
        },
        classifiedId: classifiedId || null,
        breederSlug: '',
        breederName: targetName,
        lastMessage: firstMessageText.substring(0, 80),
        updatedAt: FieldValue.serverTimestamp(),
        unreadCount: { [targetUid]: 1 },
      });
      tx.set(threadRef.collection('messages').doc(), {
        senderUid: callerUid,
        senderName: callerName,
        text: firstMessageText,
        createdAt: FieldValue.serverTimestamp(),
        read: false,
      });
    });

    const callerEmail = callerDoc.exists ? resolveEmail(callerDoc.data()!) : null;
    if (callerEmail) {
      const resend = new Resend(resendApiKey.value());
      const callerFirstName = (callerDoc.data()?.displayName as string || '').split(' ')[0] || 'there';
      const inboxUrl = siteLink(`/inbox/${threadRef.id}`);
      try {
        await sendPeerThreadInitiatorEmail(callerEmail, { firstName: callerFirstName, targetName, inboxUrl }, resend);
        console.log(`[initiatePeerThread] Initiator email sent to ${callerEmail}`);
      } catch (err) {
        console.error('[initiatePeerThread] Failed to send initiator email', { callerEmail, err });
      }
    }

    return { threadId: threadRef.id };
  }
);

// Runs daily: expires overdue classifieds and sends 7-day warning emails.
export const sweepExpiredClassifieds = onSchedule(
  { schedule: 'every 24 hours', timeZone: 'America/New_York', secrets: [resendApiKey] },
  async () => {
    const now = new Date();
    const nowTs = Timestamp.fromDate(now);
    const expiryWarningCutoffTs = Timestamp.fromDate(new Date(now.getTime() + CLASSIFIED_EXPIRY_WARNING_DAYS * 24 * 60 * 60 * 1000));
    const cleanupBeforeTs = Timestamp.fromDate(new Date(now.getTime() - CLASSIFIED_CLEANUP_AFTER_DAYS * 24 * 60 * 60 * 1000));
    const resend = new Resend(resendApiKey.value());
    const bucket = getStorage().bucket();

    // 1. Expire overdue active classifieds
    try {
      const expiredSnap = await db.collection('classifieds')
        .where('status', '==', 'active')
        .where('expires_at', '<', nowTs)
        .get();
      const batch = db.batch();
      expiredSnap.docs.forEach(d => batch.update(d.ref, { status: 'expired' }));
      if (!expiredSnap.empty) {
        await batch.commit();
        console.log(`[sweepExpiredClassifieds] Expired ${expiredSnap.size} classifieds`);

        for (const d of expiredSnap.docs) {
          const c = d.data();
          const ownerUid = c.owner_uid as string;
          try {
            const userDoc = await db.collection('users').doc(ownerUid).get();
            if (!userDoc.exists) continue;
            const userEmail = resolveEmail(userDoc.data()!);
            if (!userEmail) continue;
            const firstName = (userDoc.data()?.displayName as string || '').split(' ')[0] || 'there';
            const category = (c.category as string) || 'iso';
            const expiresAtStr = (c.expires_at as Timestamp).toDate().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
            const classifiedUrl = siteLink(`/classified/${d.id}`);
            await sendClassifiedExpiredEmail(userEmail, {
              firstName,
              categoryLabel: CATEGORY_LABELS[category] || category,
              expiresAt: expiresAtStr,
              classifiedUrl,
              title: c.title,
            }, resend);
            console.log(`[sweepExpiredClassifieds] Expired email sent to ${userEmail} for ${d.id}`);
          } catch (err) {
            console.error('[sweepExpiredClassifieds] Failed to send expired email for', d.id, err);
          }
        }
      }
    } catch (err) {
      console.error('[sweepExpiredClassifieds] Failed to expire classifieds', err);
    }

    // 2. Send 7-day expiry warnings
    try {
      const warningSnap = await db.collection('classifieds')
        .where('status', '==', 'active')
        .where('expires_at', '>', nowTs)
        .where('expires_at', '<=', expiryWarningCutoffTs)
        .where('expiry_warning_sent', '==', false)
        .get();

      for (const classifiedDoc of warningSnap.docs) {
        const classified = classifiedDoc.data();
        const ownerUid = classified.owner_uid as string;
        try {
          const userDoc = await db.collection('users').doc(ownerUid).get();
          if (!userDoc.exists) continue;
          const userEmail = resolveEmail(userDoc.data()!);
          if (!userEmail) continue;
          const firstName = (userDoc.data()?.displayName as string || '').split(' ')[0] || 'there';
          const category = (classified.category as string) || 'iso';
          const expiresAtStr = (classified.expires_at as Timestamp).toDate().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
          const classifiedUrl = siteLink(`/classified/${classifiedDoc.id}`);
          await sendClassifiedExpiryWarningEmail(userEmail, {
            firstName,
            categoryLabel: CATEGORY_LABELS[category] || category,
            expiresAt: expiresAtStr,
            classifiedUrl,
            title: classified.title,
          }, resend);
          await classifiedDoc.ref.update({ expiry_warning_sent: true });
          console.log(`[sweepExpiredClassifieds] Warning sent to ${userEmail} for ${classifiedDoc.id}`);
        } catch (err) {
          console.error('[sweepExpiredClassifieds] Failed to send warning for', classifiedDoc.id, err);
        }
      }
    } catch (err) {
      console.error('[sweepExpiredClassifieds] Failed to query classifieds for warnings', err);
    }

    // 3. Cleanup dead listings (expired/discarded) older than 7 days
    try {
      const deadSnap = await db.collection('classifieds')
        .where('status', 'in', ['expired', 'discarded'])
        .where('expires_at', '<', cleanupBeforeTs)
        .get();

      for (const deadDoc of deadSnap.docs) {
        const data = deadDoc.data();
        // Skip image deletion if this listing was cloned — the clone references the same Storage file.
        if (!data.cloned_to && data.image_url) {
          const path = getStoragePathFromUrl(data.image_url);
          const ownerUid = data.owner_uid as string | undefined;
          if (path && ownerUid && path.startsWith(`classifieds/${ownerUid}/`)) {
            await bucket.file(path).delete().catch(() => {/* ignore */});
          }
        }
        await deadDoc.ref.delete();
      }
      if (!deadSnap.empty) console.log(`[sweepExpiredClassifieds] Cleaned up ${deadSnap.size} dead listings and their images`);
    } catch (err) {
      console.error('[sweepExpiredClassifieds] Dead listing cleanup failed', err);
    }

    // 4. Cleanup rejected drafts older than 7 days
    try {
      const rejectedSnap = await db.collection('draft_classified_history')
        .where('draft_meta.status', '==', 'rejected')
        .where('draft_meta.archivedAt', '<', cleanupBeforeTs)
        .get();

      for (const rejDoc of rejectedSnap.docs) {
        const data = rejDoc.data();
        const imageUrl = data.snapshot?.image_url;
        const ownerUid = data.snapshot?.owner_uid as string | undefined;
        if (imageUrl && ownerUid) {
          const path = getStoragePathFromUrl(imageUrl);
          if (path && path.startsWith(`classifieds/${ownerUid}/`)) {
            await bucket.file(path).delete().catch(() => {/* ignore */});
          }
        }
        await rejDoc.ref.delete();
      }
      if (!rejectedSnap.empty) console.log(`[sweepExpiredClassifieds] Cleaned up ${rejectedSnap.size} rejected drafts and their images`);
    } catch (err) {
      console.error('[sweepExpiredClassifieds] Rejected draft cleanup failed', err);
    }
  }
);

// Runs nightly: deletes orphaned profile images from Storage.
// A profile image is orphaned if its storage path appears under profiles/ but is not
// referenced by any directory_members or draft_profiles document.
export const sweepExpiredFarmImages = onSchedule(
  { schedule: 'every 24 hours', timeZone: 'America/New_York' },
  async () => {
    const bucket = getStorage().bucket();

    // 1. Collect all storage paths currently referenced in Firestore
    const referencedPaths = new Set<string>();

    try {
      const [liveSnap, draftSnap] = await Promise.all([
        db.collection('directory_members').get(),
        db.collection('draft_profiles').get(),
      ]);

      for (const doc of [...liveSnap.docs, ...draftSnap.docs]) {
        const media = doc.data().media;
        if (!media) continue;
        if (media.logoStoragePath) referencedPaths.add(media.logoStoragePath);
        for (const p of (media.galleryStoragePaths ?? [])) {
          if (p) referencedPaths.add(p);
        }
      }

      console.log(`[sweepExpiredFarmImages] ${referencedPaths.size} referenced profile storage paths`);
    } catch (err) {
      console.error('[sweepExpiredFarmImages] Failed to collect referenced paths', err);
      return;
    }

    // 2. List all files under profiles/ and delete any that are not referenced.
    // A 1-hour grace period skips recently uploaded files that may not yet be written
    // to Firestore (e.g., flushUploads completed but handleSave Firestore write is in flight).
    const ONE_HOUR_MS = 60 * 60 * 1000;
    const now = Date.now();

    try {
      const [files] = await bucket.getFiles({ prefix: 'profiles/' });
      let deleted = 0;

      await chunkAll(files, 50, async (file) => {
        if (referencedPaths.has(file.name)) return;
        const created = new Date(file.metadata.timeCreated as string).getTime();
        if (now - created < ONE_HOUR_MS) return; // Grace period
        await file.delete().catch(() => {/* already gone */});
        deleted++;
      });

      console.log(`[sweepExpiredFarmImages] Deleted ${deleted} orphaned profile images (${files.length} total scanned)`);
    } catch (err) {
      console.error('[sweepExpiredFarmImages] Storage sweep failed', err);
    }
  }
);

// Runs every morning: emails and messages farm owners whose membership is up for renewal, 30
// days before it is due, on the day, and a week before the grace period ends.
export const sweepMembershipReminders = onSchedule(
  // The long timeout matters: a reminder cut off after it is recorded is never sent.
  { schedule: '0 10 * * *', timeZone: 'America/New_York', secrets: [resendApiKey], timeoutSeconds: 540 },
  async () => {
    const resend = new Resend(resendApiKey.value());
    const result = await sendMembershipReminders(db, (to, message) => sendMembershipEmail(to, message, resend));
    console.log('[sweepMembershipReminders] Done', result);
  }
);

// Runs every 30 min: emails participants who have unread messages in threads that
// went quiet more than 2 hours ago. One email per qualifying thread per sweep.
// Uses lastNotifiedAt[uid] to avoid re-notifying on the same unread batch.
export const sweepUnreadThreadNotifications = onSchedule(
  { schedule: 'every 30 minutes', timeZone: 'America/New_York', secrets: [resendApiKey] },
  async () => {
    const resend = new Resend(resendApiKey.value());
    const now = Date.now();
    const twoHoursAgo = Timestamp.fromDate(new Date(now - 2 * 60 * 60 * 1000));
    const thirtyDaysAgo = Timestamp.fromDate(new Date(now - 30 * 24 * 60 * 60 * 1000));

    const snapshot = await db.collection('inquiry_threads')
      .where('updatedAt', '>=', thirtyDaysAgo)
      .where('updatedAt', '<', twoHoursAgo)
      .get();

    console.log(`[sweepUnreadThreadNotifications] Checking ${snapshot.size} threads`);

    for (const threadDoc of snapshot.docs) {
      const thread = threadDoc.data();
      const participants: string[] = thread.participants || [];

      for (const uid of participants) {
        if (uid === 'admin') continue;
        if (thread.type === 'support' && uid !== thread.userUid) continue;

        const unread: number = thread.unreadCount?.[uid] ?? 0;
        if (unread === 0) continue;

        const lastNotified: Timestamp | undefined = thread.lastNotifiedAt?.[uid];
        if (lastNotified && lastNotified.toMillis() >= (thread.updatedAt as Timestamp).toMillis()) continue;

        const userDoc = await db.collection('users').doc(uid).get();
        if (!userDoc.exists) continue;
        const userData = userDoc.data()!;
        const email = resolveEmail(userData);
        if (!email) continue;

        const inboxUrl = siteLink(`/inbox/${threadDoc.id}`);

        try {
          await threadDoc.ref.update({ [`lastNotifiedAt.${uid}`]: FieldValue.serverTimestamp() });

          if (thread.type === 'support') {
            const firstName = (userData.displayName as string || '').split(' ')[0] || 'there';
            await sendUnreadSupportNudgeEmail(email, { firstName, inboxUrl }, resend);
          } else if (thread.type === 'inquiry') {
            const isBuyer = uid === thread.userUid;
            const senderName = isBuyer
              ? (thread.breederName as string || 'Someone')
              : formatDisplayName(thread.userName || 'Someone');
            await sendUnreadNudgeEmail(email, { senderName, inboxUrl }, resend);
          } else {
            const otherUid = participants.find(p => p !== uid && p !== 'admin');
            const senderName = (otherUid && thread.peerParticipantNames?.[otherUid])
              || formatDisplayName(thread.userName || 'Someone');
            await sendUnreadNudgeEmail(email, { senderName, inboxUrl }, resend);
          }

          console.log(`[sweepUnreadThreadNotifications] Notified ${uid} for thread ${threadDoc.id}`);
        } catch (err) {
          console.error(`[sweepUnreadThreadNotifications] Failed for uid=${uid} thread=${threadDoc.id}`, err);
        }
      }
    }
  }
);

// Fires when a new message document is created inside any inquiry thread.
// Sends FCM push notifications to participants who have unread messages and registered
// FCM tokens. Stale tokens are automatically removed from Firestore on send failure.
//
// Note: this supplements sweepUnreadThreadNotifications (email nudge) — it does not
// replace it. Users without registered tokens continue to receive the email nudge.
export const onInquiryMessageCreated = onDocumentCreated(
  { document: 'inquiry_threads/{threadId}/messages/{messageId}' },
  async (event) => {
    const messageData = event.data?.data();
    if (!messageData) return;

    const threadId = event.params.threadId;
    const senderUid = messageData.senderUid as string;

    // Support threads persist per-user forever; reopen one the admin closed as
    // soon as its owner writes again, so it resurfaces in the admin queue.
    try {
      await maybeReopenSupportThread(db, threadId, senderUid);
    } catch (err) {
      console.error('[onInquiryMessageCreated] reopen-on-reply error:', err);
    }

    try {
      await notifyMessageParticipants(
        db,
        threadId,
        {
          senderUid: messageData.senderUid as string,
          text: messageData.text as string | undefined,
          senderName: messageData.senderName as string | undefined,
        },
        (msg) => getMessaging().sendEachForMulticast(msg)
      );
    } catch (err) {
      // Log but do not rethrow — a push failure must never cause the function to retry
      // and re-process the message creation event.
      console.error('[onInquiryMessageCreated] push notification error:', err);
    }
  }
);

// Keeps the Sent/Read status in the chat list current, whoever or whatever sent the message.
export const onInquiryMessageWritten = onDocumentWritten(
  // Safe to repeat, and a missed run would leave the wrong status in the list.
  { document: 'inquiry_threads/{threadId}/messages/{messageId}', retry: true },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    // Flagging and moderation also write to messages; they don't change who read them.
    if (before && after && before.read === after.read) return;
    await syncThreadReadStatus(db, event.params.threadId);
  }
);

// QA helper: sends a push notification to the caller's own registered FCM tokens,
// so testing the opt-in flow doesn't require a second account to send a real message.
// Goes through the exact same send-and-prune path as onInquiryMessageCreated.
const TEST_PUSH_RATE_LIMIT_MS = 60 * 1000;

export const sendTestPushNotification = onCall(async (request) => {
  if (!request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Must be signed in.');
  }

  const uid = request.auth.uid;
  const userRef = db.collection('users').doc(uid);

  const userSnap = await userRef.get();
  const lastSentAt = userSnap.data()?.lastTestNotificationAt as Timestamp | undefined;
  const { limited, waitSeconds } = checkTestPushRateLimit(
    lastSentAt?.toMillis(),
    Date.now(),
    TEST_PUSH_RATE_LIMIT_MS
  );
  if (limited) {
    throw new HttpsError('resource-exhausted', `Please wait ${waitSeconds}s before sending another test notification.`);
  }

  const { tokenCount } = await sendPushAndPruneStaleTokens(
    db,
    uid,
    { title: 'Test notification', body: 'If you can see this, push notifications are working!' },
    siteLink('/inbox'),
    (msg) => getMessaging().sendEachForMulticast(msg)
  );

  if (tokenCount === 0) {
    throw new HttpsError('failed-precondition', 'No push tokens registered — enable notifications first.');
  }

  await userRef.update({ lastTestNotificationAt: FieldValue.serverTimestamp() });

  return { ok: true, tokenCount };
});

// Verifies that every file uploaded to profiles/ or classifieds/ is actually an image
// by checking magic bytes. Deletes any file that fails — guards against a client that
// lies about contentType in the upload metadata.
// Scoped to the production bucket so it doesn't fire in staging/secondary buckets.
export const verifyUploadedImage = onObjectFinalized(
  { bucket: 'ct-chickens.firebasestorage.app' },
  async (event) => {
    const filePath = event.data.name;
    if (!filePath) return;
    if (!filePath.startsWith('profiles/') && !filePath.startsWith('classifieds/')) return;

    const bucket = getStorage().bucket(event.data.bucket);
    const file = bucket.file(filePath);

    let buffer: Buffer;
    try {
      [buffer] = await file.download({ start: 0, end: 11 });
    } catch {
      return; // File already gone
    }

    const isJpeg = buffer[0] === 0xFF && buffer[1] === 0xD8;
    const isPng  = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47;
    const isGif  = buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46;
    // WebP: bytes 0-3 = "RIFF", bytes 8-11 = "WEBP"
    const isWebP = buffer.length >= 12
      && buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46
      && buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50;

    if (!isJpeg && !isPng && !isGif && !isWebP) {
      console.warn(`[verifyUploadedImage] Non-image bytes detected, deleting: ${filePath}`);
      await file.delete().catch(() => {});
    }
  }
);

// Hosting sends /directory/<slug> and /classified/<docId> here, so shared links get their own
// preview. No App Check: Facebook can't send it.
export const sharePreview = onRequest({ invoker: 'public', maxInstances: 10 }, async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.set('Allow', 'GET, HEAD').status(405).end();
    return;
  }
  // A saved copy could name files that a later deploy has removed.
  res.set('Cache-Control', 'private, no-cache');
  const page = await buildSharePage(db, {
    host: req.get('x-forwarded-host'), // the plain host is this function's own
    path: req.path,
    query: req.originalUrl.match(/\?.*$/)?.[0] ?? '',
  });
  if ('redirect' in page) res.redirect(page.redirect);
  else res.type('html').send(page.html);
});

export { postWeeklyFeaturedMember } from './weeklyFeaturedPost';
