import type { Breeder } from '../types';
import { generateSlug } from './useBreederUtils';

const SITE_URL = 'https://ctchickens.com';

/**
 * Public link to a member's page, for sharing and printing. Always the live site, and
 * without a "#": Facebook drops everything after it. openPlainFarmLink handles these.
 *
 * These get printed on flyers, so they have to keep working.
 */
export const farmLink = (breeder: Pick<Breeder, 'name'>): string =>
  `${SITE_URL}/directory/${generateSlug(breeder.name)}`;

/**
 * Turns /directory/some-farm into the /#/directory/some-farm address the router uses.
 * Must run before the router is created.
 */
export const openPlainFarmLink = (): void => {
  const { pathname, search, hash } = window.location;
  if (hash || !/^\/directory\/[^/]+\/?$/.test(pathname)) return;
  window.history.replaceState(null, '', `/${search}#${pathname.replace(/\/$/, '')}`);
};
