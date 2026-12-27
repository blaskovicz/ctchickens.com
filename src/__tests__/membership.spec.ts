/** Unit tests for the membership date rules and admin actions. No emulator needed. */
import { describe, it, expect } from 'vitest';
import {
  addYear, isValidDay, membershipState, paymentPeriod, todayInConnecticut
} from '../shared-membership';
import type { Membership, MembershipRequest } from '../shared-membership';
import { applyMembershipAction, summarizeMembership, updateMembershipRecord } from '../../functions/src/membershipHelpers';

const NOW = new Date('2026-12-24T17:00:00Z');
type Listing = { verified: boolean; memberSince: number | null; foundingMember: boolean };
const farm = (over: Partial<Listing> = {}): Listing => ({ verified: false, memberSince: null, foundingMember: false, ...over });

const payment = (over: Record<string, unknown> = {}) => ({
  slug: 'pond-place', entryId: 'p1', action: 'payment', date: '2026-12-01', plan: 'standard', amountCents: 4900, method: 'venmo', ...over
}) as MembershipRequest;

/** Applies actions in order, carrying the farm's state along as Firestore would. */
const run = (listing: Listing, requests: MembershipRequest[], now = NOW) => {
  let state = { membership: null as Membership | null, verified: listing.verified, memberSince: listing.memberSince };
  for (const r of requests) {
    state = applyMembershipAction(state.membership, { ...listing, ...state }, r, 'admin', now) ?? state;
  }
  return state;
};

describe('membership dates', () => {
  it('uses the calendar day in Connecticut', () => {
    expect(todayInConnecticut(new Date('2027-01-01T03:00:00Z'))).toBe('2026-12-31');
  });

  it('rejects days that do not exist', () => {
    expect(isValidDay('2026-02-30')).toBe(false);
    expect(isValidDay('12/24/2026')).toBe(false);
    expect(isValidDay('2028-02-29')).toBe(true);
  });

  it('handles leap days', () => {
    expect(addYear('2028-02-29')).toBe('2029-02-28');
    expect(addYear('2026-03-14')).toBe('2027-03-14');
  });

  it('covers 12 months from payment, and continues from the due date until grace runs out', () => {
    expect(paymentPeriod(null, '2026-03-14')).toEqual({ start: '2026-03-14', end: '2027-03-14' });
    expect(paymentPeriod('2027-03-14', '2027-02-20')).toEqual({ start: '2027-03-14', end: '2028-03-14' });
    expect(paymentPeriod('2027-03-14', '2027-04-13')).toEqual({ start: '2027-03-14', end: '2028-03-14' });
    expect(paymentPeriod('2027-03-14', '2027-04-14')).toEqual({ start: '2027-04-14', end: '2028-04-14' });
  });

  it('sorts farms into states, and never calls one without a due date overdue', () => {
    const state = (paidThrough: string | null, today: string, comp = false) => membershipState({ comp, paidThrough }, true, today);
    expect(state('2027-03-14', '2027-02-11')).toBe('current');
    expect(state('2027-03-14', '2027-02-12')).toBe('due-soon');
    expect(state('2027-03-14', '2027-03-14')).toBe('due-soon');
    expect(state('2027-03-14', '2027-03-15')).toBe('overdue');
    expect(state('2027-03-14', '2027-04-13')).toBe('overdue');
    expect(state('2027-03-14', '2027-04-14')).toBe('lapsed');
    expect(state(null, '2040-01-01')).toBe('no-date');
    expect(state(null, '2040-01-01', true)).toBe('comp');
    expect(membershipState(null, false, '2027-01-01')).toBe('none');
  });
});

describe('membership actions', () => {
  it('verifies a farm on its first payment', () => {
    const r = run(farm(), [payment()]);
    expect(r).toMatchObject({ verified: true, memberSince: 2026, membership: { plan: 'standard', paidThrough: '2027-12-01' } });
  });

  it('keeps founders on the founder plan, even after a long lapse', () => {
    const paid = run(farm({ foundingMember: true }), [payment({ plan: 'founder', amountCents: 2500 })]);
    const later = applyMembershipAction(
      paid.membership, farm({ memberSince: 2026 }), payment({ entryId: 'p2', date: '2030-06-01', plan: 'standard' }), 'admin', new Date('2030-06-01T17:00:00Z')
    )!;
    expect(later).toMatchObject({ verified: true, memberSince: 2026, membership: { plan: 'founder', paidThrough: '2031-06-01' } });
  });

  it('ignores a repeat of the same entry', () => {
    const r = run(farm(), [payment(), payment()]);
    expect(r.membership!.log).toHaveLength(1);
    expect(r.membership!.paidThrough).toBe('2027-12-01');
  });

  it('imports a verified farm without guessing a due date, and only once', () => {
    const imp = (entryId: string) => ({ slug: 'pond-place', entryId, action: 'import', memberSince: 2026 }) as MembershipRequest;
    const listing = farm({ verified: true, foundingMember: true });
    const r = run(listing, [imp('i1'), imp('i2')]);
    expect(r).toMatchObject({ verified: true, memberSince: 2026, membership: { plan: 'founder', paidThrough: null } });
    expect(r.membership!.log).toHaveLength(1);
    expect(run(farm({ verified: true }), [imp('i1')]).membership!.plan).toBeNull();
    expect(() => run(farm(), [imp('i1')])).toThrow(/isn't verified/);

    const dated = run(listing, [imp('i1'), payment({ date: '2026-03-14' })]);
    expect(dated.membership!.paidThrough).toBe('2027-03-14');
  });

  it('can import again after an import was undone, keeping the log', () => {
    const imp = (entryId: string, action = 'import') => ({ slug: 'pond-place', entryId, action, memberSince: 2026 }) as MembershipRequest;
    const r = run(farm({ verified: true }), [imp('i1'), imp('i1', 'undo'), imp('i2')]);
    expect(r.memberSince).toBe(2026);
    expect(r.membership!.log.map(e => [e.id, !!e.undoneAt])).toEqual([['i1', true], ['i2', false]]);
  });

  it('undoes entries newest first, restoring exactly what was there', () => {
    const undo = (entryId: string) => ({ slug: 'pond-place', entryId, action: 'undo' }) as MembershipRequest;
    const two = [payment(), payment({ entryId: 'p2', date: '2026-12-20' })];
    expect(() => run(farm(), [...two, undo('p1')])).toThrow(/most recent/);
    expect(run(farm(), [...two, undo('p2')])).toMatchObject({ verified: true, membership: { paidThrough: '2027-12-01' } });

    const all = run(farm(), [...two, undo('p2'), undo('p2'), undo('p1')]);
    expect(all).toMatchObject({ verified: false, memberSince: null, membership: { plan: null, paidThrough: null } });
    expect(all.membership!.log.every(e => e.undoneAt)).toBe(true);
    // A farm that was verified before the entry stays verified
    expect(run(farm({ verified: true }), [payment(), undo('p1')]).verified).toBe(true);
  });

  it('removes verification, and undo brings the paid time back', () => {
    const remove = { slug: 'pond-place', entryId: 'r1', action: 'remove' } as MembershipRequest;
    const removed = run(farm(), [payment(), remove]);
    expect(removed).toMatchObject({ verified: false, memberSince: 2026, membership: { paidThrough: null } });
    const back = run(farm(), [payment(), remove, { ...remove, action: 'undo' } as MembershipRequest]);
    expect(back).toMatchObject({ verified: true, membership: { paidThrough: '2027-12-01' } });
  });

  it('comps a farm with no due date', () => {
    const comp = { slug: 'pond-place', entryId: 'c1', action: 'comp', date: '2026-12-01', plan: 'standard' } as MembershipRequest;
    expect(run(farm(), [comp])).toMatchObject({ verified: true, membership: { comp: true, paidThrough: null } });
  });

  it('does not turn a badge on for a payment that already ran out', () => {
    expect(run(farm(), [payment({ date: '2025-03-01' })])).toMatchObject({ verified: false, memberSince: 2025 });
  });

  it('refuses bad input', () => {
    expect(() => run(farm(), [payment({ date: '2026-12-25' })])).toThrow(/future/);
    // A date field turns a typed "26" into the year 0026
    expect(() => run(farm({ verified: true }), [payment({ date: '0026-03-14' })])).toThrow(/2020 or later/);
    expect(() => run(farm(), [payment({ amountCents: 0 })])).toThrow(/amount/);
    expect(() => run(farm(), [payment({ method: 'iou' })])).toThrow(/method/);
    expect(() => run(farm(), [payment({ plan: '' })])).toThrow(/plan/);
    expect(() => run(farm(), [payment(), payment({ entryId: 'p2', date: '2026-11-01' })])).toThrow(/date order/);
  });
});

describe('updateMembershipRecord', () => {
  const fakeDb = (docs: Record<string, any>) => {
    const writes: any[] = [];
    const tx = {
      get: async (path: string) => ({ exists: !!docs[path], data: () => docs[path] }),
      set: (path: string, data: any) => writes.push(['set', path, data]),
      update: (path: string, data: any) => writes.push(['update', path, data]),
    };
    const db = {
      collection: (c: string) => ({ doc: (id: string) => `${c}/${id}` }),
      runTransaction: (fn: any) => fn(tx),
    };
    return { db: db as any, writes };
  };

  it('writes the private record and only the two public fields', async () => {
    const { db, writes } = fakeDb({ 'directory_members/pond-place': { account: { status: 'published', isVerified: false } } });
    expect(await updateMembershipRecord(db, payment(), 'admin', NOW)).toEqual({ applied: true });
    expect(writes[0].slice(0, 2)).toEqual(['set', 'memberships/pond-place']);
    expect(writes[1]).toEqual(['update', 'directory_members/pond-place', { 'account.isVerified': true, 'account.memberSince': 2026 }]);
  });

  it('refuses unpublished farms and bad slugs', async () => {
    const { db, writes } = fakeDb({});
    await expect(updateMembershipRecord(db, payment(), 'admin', NOW)).rejects.toThrow(/published listing/);
    await expect(updateMembershipRecord(db, payment({ slug: 'a/b' }), 'admin', NOW)).rejects.toThrow(/slug/);
    expect(writes).toEqual([]);
  });
});

describe('what an owner sees', () => {
  const paid = () => run(farm({ foundingMember: true }), [payment({ date: '2026-01-17', plan: 'founder', amountCents: 2500, note: 'private', reference: 'ABC' })]).membership!;
  const at = (day: string) => new Date(`${day}T17:00:00Z`);

  it('leaves out notes, references and admin ids', () => {
    expect(summarizeMembership(paid(), { verified: true, foundingMember: true }, at('2026-06-01'))).toEqual({
      plan: 'founder', comp: false, paidThrough: '2027-01-17', payTo: null,
      payments: [{ date: '2026-01-17', amountCents: 2500, method: 'venmo' }],
    });
  });

  it('sends payment details only when a payment is due', () => {
    const payTo = (day: string, verified = true) => summarizeMembership(paid(), { verified, foundingMember: true }, at(day)).payTo;
    expect(payTo('2026-12-17')).toBeNull();
    expect(payTo('2026-12-18')).toBeTruthy();
    expect(payTo('2027-06-01')).toBeTruthy();
    expect(payTo('2026-06-01', false)).toBeTruthy();
    expect(summarizeMembership(null, { verified: false, foundingMember: false }, NOW).payTo).toBeNull();
  });

  it('never asks a free member to pay, and hides undone payments', () => {
    const comp = run(farm(), [{ slug: 'pond-place', entryId: 'c1', action: 'comp', date: '2026-01-01', plan: 'standard' }]).membership;
    expect(summarizeMembership(comp, { verified: true, foundingMember: false }, at('2030-01-01'))).toMatchObject({ comp: true, payTo: null });
    const undone = run(farm(), [payment(), { slug: 'pond-place', entryId: 'p1', action: 'undo' }]).membership;
    expect(summarizeMembership(undone, { verified: false, foundingMember: false }, NOW).payments).toEqual([]);
  });
});
