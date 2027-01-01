/**
 * Copies who sent a thread's latest message, and whether it was read, onto the thread, so
 * the chat list can show it without loading every chat's messages. `lastMessageAt` says which message that is about: while it is behind the thread's
 * `updatedAt`, a newer message has been sent and the status is out of date.
 *
 * Always looks up the latest message instead of trusting the event that triggered it:
 * events can arrive late or out of order, for example when a message is read right away.
 *
 * @returns true if the thread was updated.
 */
export async function syncThreadReadStatus(db: any, threadId: string): Promise<boolean> {
  const threadRef = db.collection('inquiry_threads').doc(threadId);
  const latestQuery = threadRef.collection('messages').orderBy('createdAt', 'desc').limit(1);

  return db.runTransaction(async (tx: any) => {
    const [threadSnap, latestSnap] = await Promise.all([tx.get(threadRef), tx.get(latestQuery)]);
    const thread = threadSnap.data();
    const latest = latestSnap.docs[0]?.data();
    if (!thread || !latest?.createdAt) return false;

    const lastSenderUid = latest.senderUid as string;
    const lastMessageRead = latest.read === true;
    const lastMessageAt = latest.createdAt;
    if (
      thread.lastSenderUid === lastSenderUid &&
      thread.lastMessageRead === lastMessageRead &&
      thread.lastMessageAt?.toMillis() === lastMessageAt.toMillis()
    ) return false;

    tx.update(threadRef, { lastSenderUid, lastMessageRead, lastMessageAt });
    return true;
  });
}
