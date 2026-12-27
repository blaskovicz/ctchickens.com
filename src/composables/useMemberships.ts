import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';
import type { MembershipSummary } from '../shared-membership';

/** Membership summaries by slug, for farms the signed-in user owns. */
export async function fetchMemberships(slugs: string[]): Promise<Record<string, MembershipSummary>> {
  const getMemberships = httpsCallable<{ slugs: string[] }, Record<string, MembershipSummary>>(functions, 'getMemberships');
  return (await getMemberships({ slugs })).data;
}
