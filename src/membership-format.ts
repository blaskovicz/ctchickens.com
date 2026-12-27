import type { PaymentMethod } from './shared-membership';

export const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });

export const formatMoney = (cents: number) =>
  `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

export const METHOD_LABELS: Record<PaymentMethod, string> = { paypal: 'PayPal', venmo: 'Venmo', zelle: 'Zelle', cash: 'Cash', other: 'Other' };
