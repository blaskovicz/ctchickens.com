import type { Breeder } from '../types';
import { generateSlug } from './useBreederUtils';

const SITE_URL = 'https://ctchickens.com';

/**
 * Public link to a member's page, for sharing and printing. Always the live site.
 *
 * These get printed on flyers, so they have to keep working.
 */
export const farmLink = (breeder: Pick<Breeder, 'name'>): string =>
  `${SITE_URL}/directory/${generateSlug(breeder.name)}`;

/** Public link to a classified, for sharing. Always the live site. */
export const classifiedLink = (id: string): string => `${SITE_URL}/classified/${id}`;

/** The link inside a QR code. The utm tags let GA4 count scans, and where they came from. */
export const farmQrLink = (breeder: Pick<Breeder, 'name'>, source: 'flyer' | 'flyer_tab' | 'share_dialog'): string =>
  `${farmLink(breeder)}?utm_source=${source}&utm_medium=qr`;
