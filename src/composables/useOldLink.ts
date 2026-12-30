/**
 * Turns an old "/#/directory/some-farm" address into "/directory/some-farm", or returns
 * null if it isn't one. Emails, chats and notifications already sent contain old links.
 */
export const translateOldLink = (address: string): string | null => {
  const start = address.indexOf('#');
  if (start < 0 || !address.startsWith('#/', start)) return null;

  let url: URL;
  try {
    url = new URL(address.slice(start + 1), window.location.origin);
  } catch {
    return '/';
  }
  // A path like "//example.com" would lead to another site, and replaceState throws on it.
  if (url.origin !== window.location.origin || url.pathname.startsWith('//')) return '/';

  const query = new URLSearchParams();
  // What comes after the "#" wins.
  for (const part of [address.slice(0, start).replace(/^[^?]*/, ''), url.search]) {
    new URLSearchParams(part).forEach((value, key) => query.set(key, value));
  }

  if (/^\/verify-email\/?$/i.test(url.pathname)) {
    // An email address and a token: kept after the "#", so they never reach server logs.
    return `/verify-email#${query}`;
  }
  const search = query.toString();
  return url.pathname + (search && `?${search}`) + url.hash;
};

/** Must run before the router is created. The router handles links followed later. */
export const openOldLink = (): void => {
  const address = translateOldLink(window.location.href);
  if (address) window.history.replaceState(window.history.state, '', address);
};
