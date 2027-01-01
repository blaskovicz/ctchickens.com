/** Renewal reminders and payment thank-yous, run against a small in-memory Firestore. No emulator needed. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { postChat } = vi.hoisted(() => ({ postChat: vi.fn() }));
vi.mock('../../functions/src/announcementHelpers', () => ({ postAnnouncementToSupportThread: postChat }));

import { reminderChatText, reminderMessage, reminderToSend, sendMembershipReminders } from '../../functions/src/membershipReminders';
import { renderTemplate } from '../../functions/src/emailHelpers';
import { updateMembershipRecord } from '../../functions/src/membershipHelpers';
import { sendPaymentThankYou, thankYouMessage } from '../../functions/src/paymentThankYou';
import { memberChatText } from '../../functions/src/memberMessages';

const DUE = '2027-01-17';
const on = (day: string) => new Date(`${day}T15:00:00Z`);

describe('which reminder is due', () => {
  const stage = (today: string, over = {}, verified = true) =>
    reminderToSend({ comp: false, paidThrough: DUE, ...over }, verified, today);

  it('sends 30 days before, on the day, and a week before grace ends', () => {
    expect(stage('2026-12-17')).toBeNull();
    expect(stage('2026-12-18')).toBe('soon');
    expect(stage('2027-01-16')).toBe('soon');
    expect(stage(DUE)).toBe('due');
    expect(stage('2027-02-08')).toBe('due');
    expect(stage('2027-02-09')).toBe('late');
    expect(stage('2027-02-16')).toBe('late');
    expect(stage('2027-02-17')).toBeNull();
  });

  it('sends each one once per due date', () => {
    const reminders = [{ dueDate: DUE, stage: 'soon' as const, sentAt: '' }];
    expect(stage('2026-12-28', { reminders })).toBeNull();
    expect(stage(DUE, { reminders })).toBe('due');
    expect(stage('2027-12-20', { paidThrough: '2028-01-17', reminders })).toBe('soon');
    // Even after the due date was corrected, reminded about, and corrected back.
    expect(stage('2026-12-28', { reminders: [...reminders, { dueDate: '2027-01-22', stage: 'soon', sentAt: '' }] })).toBeNull();
  });

  it('never reminds free, unverified or undated farms', () => {
    expect(stage(DUE, { comp: true })).toBeNull();
    expect(stage(DUE, {}, false)).toBeNull();
    expect(stage(DUE, { paidThrough: null })).toBeNull();
  });
});

describe('what it says', () => {
  const message = (stage: 'soon' | 'due' | 'late', today: string, founder = true) => reminderMessage({
    stage, today, founder, slug: 'pond-place', businessName: 'Pond Place (Ruth F)', ownerName: 'Ruth Foster', dueDate: DUE,
  });

  it('names the farm, date and price', () => {
    const m = message('soon', '2026-12-27');
    expect(m.subject).toBe('Pond Place is up for renewal on January 17');
    expect(m.firstName).toBe('Ruth');
    expect(m.lines[0]).toBe('The CT Chickens membership for Pond Place is up for renewal on January 17. You can renew for another year at your founder rate of $25.');
    expect(message('soon', '2026-12-27', false).lines[0]).toContain('for another year for $49.');
    expect(reminderChatText(m)).toContain('[Open your farm page](https://ctchickens.com/directory/pond-place)');
  });

  it('links to the farm page and inbox in the email', () => {
    const html = renderTemplate('membership-body.html', { ...message('soon', '2026-12-27') });
    expect(html).toContain('href="https://ctchickens.com/directory/pond-place"');
    expect(html).toMatch(/href="https:\/\/ctchickens\.com\/inbox"[^>]*>Send us a message/);
  });

  it('fits the day it goes out', () => {
    expect(message('due', DUE).subject).toContain('up for renewal today');
    expect(message('due', '2027-01-20').subject).toContain('was up for renewal on January 17');
    expect(message('late', '2027-02-09').subject).toBe('Renew Pond Place by February 16 to keep your Verified badge');
  });
});

describe('what the thank-you says', () => {
  const thanks = (over = {}) => thankYouMessage({
    slug: 'pond-place', businessName: 'Pond Place (Ruth F)', ownerName: 'Ruth Foster', amountCents: 2500, paidThrough: '2028-01-17', renewal: true, ...over,
  });

  it('confirms the amount and the new date', () => {
    expect(thanks().subject).toBe('Your Pond Place membership is renewed');
    expect(memberChatText(thanks())).toBe([
      'Hi Ruth!',
      "Thank you! We have received and recorded your $25 payment for your Pond Place membership renewal. You're all set through January 17, 2028.",
      'Thank you for continuing to support our site!',
      '[Open your farm page](https://ctchickens.com/directory/pond-place)',
    ].join('\n\n'));
  });

  it("doesn't call a first payment a renewal", () => {
    const first = thanks({ renewal: false, amountCents: 4950, ownerName: undefined });
    expect(first.subject).toBe('Your Pond Place membership is active');
    expect(first.firstName).toBe('there');
    expect(first.lines[0]).toContain('your $49.50 payment for your Pond Place membership. You');
    expect(first.lines[1]).toBe('Thank you for supporting our site!');
  });
});

describe('sending', () => {
  let data: Record<string, any>;
  const snap = (path: string) => ({ exists: path in data, data: () => data[path] && structuredClone(data[path]) });
  const ref = (path: string) => ({
    path,
    get: async () => snap(path),
    update: async (v: object) => { Object.assign(data[path], v); },
  });
  const db: any = {
    collection: (name: string) => {
      const filters: [string, string, string][] = [];
      const query = {
        doc: (id: string) => ref(`${name}/${id}`),
        where: (...f: [string, string, string]) => { filters.push(f); return query; },
        get: async () => ({
          docs: Object.keys(data).filter(p => p.startsWith(`${name}/`))
            .filter(p => filters.every(([k, op, v]) => typeof data[p][k] === 'string' && (op === '>=' ? data[p][k] >= v : data[p][k] <= v)))
            .map(p => ({ id: p.split('/')[1], ref: ref(p) })),
        }),
      };
      return query;
    },
    runTransaction: (fn: any) => fn({
      get: async (r: any) => snap(r.path),
      set: (r: any, v: any) => { data[r.path] = structuredClone(v); },
      update: (r: any, v: any) => {
        for (const [k, x] of Object.entries(v)) {
          const [a, b] = k.split('.');
          if (b) data[r.path][a!][b] = x; else data[r.path][k] = x;
        }
      },
    }),
  };
  const email = vi.fn();

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    email.mockReset().mockResolvedValue(undefined);
    postChat.mockReset().mockResolvedValue(undefined);
    const paid = { id: 'p1', type: 'payment', date: '2026-01-17', recordedBy: 'zach', recordedAt: '', note: '', before: { plan: null, comp: false, paidThrough: null, verified: true, memberSince: null } };
    data = {
      'users/ruth': { displayName: 'Ruth Foster', email: 'fb@example.com', localEmail: 'ruth@example.com' },
      'users/zach': { displayName: 'Zach' },
      'directory_members/pond': { profile: { businessName: 'Pond' }, account: { ownerUid: 'ruth', status: 'published', isVerified: true, foundingMember: 1 } },
      'memberships/pond': { plan: 'founder', comp: false, paidThrough: DUE, log: [paid] },
      'directory_members/later': { profile: {}, account: { ownerUid: 'ruth', status: 'published', isVerified: true } },
      'memberships/later': { plan: 'standard', comp: false, paidThrough: '2027-06-08', log: [paid] },
      'directory_members/free': { profile: {}, account: { ownerUid: 'zach', status: 'published', isVerified: true } },
      'memberships/free': { plan: 'standard', comp: true, paidThrough: null, log: [paid] },
    };
  });

  it('emails and messages the owner once, and records it', async () => {
    expect(await sendMembershipReminders(db, email, on('2026-12-27'))).toEqual({ sent: 1, failed: 0 });
    expect(email).toHaveBeenCalledWith('ruth@example.com', expect.objectContaining({ firstName: 'Ruth' }));
    expect(postChat).toHaveBeenCalledWith(db, expect.objectContaining({ recipientUid: 'ruth', adminUid: 'zach', adminName: 'Zach', emailed: true }));
    expect(data['memberships/pond'].reminders).toMatchObject([{ dueDate: DUE, stage: 'soon' }]);

    expect(await sendMembershipReminders(db, email, on('2026-12-28'))).toEqual({ sent: 0, failed: 0 });
    expect(email).toHaveBeenCalledTimes(1);
  });

  it('still messages when the email fails, so the unread email can go out', async () => {
    email.mockRejectedValue(new Error('down'));
    expect(await sendMembershipReminders(db, email, on('2026-12-27'))).toEqual({ sent: 1, failed: 0 });
    expect(postChat).toHaveBeenCalledWith(db, expect.objectContaining({ emailed: false }));
  });

  it('tries again next time when nothing got through', async () => {
    email.mockRejectedValue(new Error('down'));
    postChat.mockRejectedValue(new Error('down'));
    expect(await sendMembershipReminders(db, email, on('2026-12-27'))).toEqual({ sent: 0, failed: 1 });
    email.mockResolvedValue(undefined);
    expect(await sendMembershipReminders(db, email, on('2026-12-28'))).toEqual({ sent: 1, failed: 0 });
  });

  it('does not repeat a reminder after a payment is recorded and undone', async () => {
    await sendMembershipReminders(db, email, on('2026-12-27'));
    const pay = { slug: 'pond', entryId: 'p2', action: 'payment', date: '2026-12-27', plan: 'founder', amountCents: 2500, method: 'venmo' } as const;
    await updateMembershipRecord(db, pay, 'zach', on('2026-12-27'));
    expect(data['memberships/pond'].paidThrough).toBe('2028-01-17');
    expect(await sendMembershipReminders(db, email, on(DUE))).toEqual({ sent: 0, failed: 0 });
    await updateMembershipRecord(db, { slug: 'pond', entryId: 'p2', action: 'undo' }, 'zach', on('2026-12-28'));
    expect(await sendMembershipReminders(db, email, on('2026-12-28'))).toEqual({ sent: 0, failed: 0 });
  });

  describe('thanking for a payment', () => {
    const pay = { slug: 'pond', entryId: 'p2', action: 'payment', date: '2026-12-31', plan: 'founder', amountCents: 2500, method: 'paypal', thankYou: true } as const;
    const record = (over = {}) => updateMembershipRecord(db, { ...pay, ...over }, 'zach', on('2026-12-31'));
    const thank = (slug = 'pond') => sendPaymentThankYou(db, { slug, entryId: 'p2', adminUid: 'zach' }, email);
    const entry = () => data['memberships/pond'].log.find((e: any) => e.id === 'p2');

    it('emails and messages the owner, and notes it on the payment', async () => {
      await record();
      expect(entry().thankYou).toEqual([]); // until something gets through
      expect(await thank()).toEqual(['email', 'chat']);
      expect(email).toHaveBeenCalledWith('ruth@example.com', expect.objectContaining({ subject: 'Your Pond membership is renewed' }));
      expect(postChat).toHaveBeenCalledWith(db, expect.objectContaining({
        recipientUid: 'ruth', adminUid: 'zach', emailed: true, text: expect.stringContaining('all set through January 17, 2028'),
      }));
      expect(entry().thankYou).toEqual(['email', 'chat']);
      expect(data['memberships/pond'].log).toHaveLength(2);
      expect(data['memberships/pond'].paidThrough).toBe('2028-01-17');
    });

    it('says which one got through, and keeps the payment when neither does', async () => {
      await record();
      email.mockRejectedValue(new Error('down'));
      expect(await thank()).toEqual(['chat']);
      expect(postChat).toHaveBeenCalledWith(db, expect.objectContaining({ emailed: false }));
      expect(entry().thankYou).toEqual(['chat']);

      postChat.mockRejectedValue(new Error('down'));
      expect(await thank()).toEqual([]);
      expect(entry()).toMatchObject({ amountCents: 2500 });
    });

    it('keeps an undo that happens while it is sending', async () => {
      await record();
      email.mockImplementation(() => updateMembershipRecord(db, { slug: 'pond', entryId: 'p2', action: 'undo' }, 'zach', on('2026-12-31')));
      await thank();
      expect(entry()).toMatchObject({ undoneBy: 'zach', thankYou: ['email', 'chat'] });
      expect(data['memberships/pond'].paidThrough).toBe(DUE);
    });

    it('goes on to the chat when the email service never answers', async () => {
      await record();
      vi.useFakeTimers();
      try {
        email.mockReturnValue(new Promise(() => {}));
        const result = thank();
        await vi.advanceTimersByTimeAsync(20_000);
        expect(await result).toEqual(['chat']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('treats the first payment as new, not a renewal', async () => {
      Object.assign(data['memberships/pond'], { paidThrough: null, log: [] });
      await record();
      await thank();
      expect(email).toHaveBeenCalledWith('ruth@example.com', expect.objectContaining({ subject: 'Your Pond membership is active' }));
    });

    it('sends nothing for a payment that was already undone', async () => {
      await record();
      await updateMembershipRecord(db, { slug: 'pond', entryId: 'p2', action: 'undo' }, 'zach', on('2026-12-31'));
      expect(await thank()).toEqual([]);
      expect(email).not.toHaveBeenCalled();
      expect(postChat).not.toHaveBeenCalled();
    });

    it('sends nothing for a farm without an owner', async () => {
      delete data['directory_members/pond'].account.ownerUid;
      await record();
      expect(await thank()).toEqual([]);
      expect(email).not.toHaveBeenCalled();
    });

    it('leaves the entry alone when no thank-you was asked for', async () => {
      await record({ thankYou: false });
      expect(entry()).not.toHaveProperty('thankYou');
    });
  });
});
