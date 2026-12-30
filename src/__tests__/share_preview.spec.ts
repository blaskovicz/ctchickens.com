/** Link previews, run against a small in-memory Firestore. No emulator needed. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { addPreview, buildSharePage, plainText, siteOrigin } from '../../functions/src/sharePreview';

const APP_PAGE = readFileSync('index.html', 'utf8');
const LOGO = 'https://firebasestorage.googleapis.com/v0/b/demo/o/logo.jpg?alt=media&token=1';
const PHOTO = 'https://lh3.googleusercontent.com/photo';
const DAY = 86400000;
const at = (ms: number) => ({ toMillis: () => ms });

const member = (over: any = {}) => ({
  profile: { businessName: 'Hilltop Hens (Sam)', town: 'Storrs, CT', memberType: 'supplier', contactEmail: 'private@example.com', ...over.profile },
  offerings: { description: 'Feed and **bedding**', ...over.offerings },
  media: { logoUrl: LOGO, galleryUrls: [PHOTO], ...over.media },
  account: { status: 'published', ...over.account },
});
const classified = (over = {}) => ({
  title: '5 hens', category: 'for_sale', location: 'Storrs, CT', price: '$5 each', description: 'Friendly',
  image_url: PHOTO, status: 'active', expires_at: at(Date.now() + DAY), ...over,
});

let docs: Record<string, any>;
const get = vi.fn(async (path: string) => ({ data: () => docs[path] }));
const db = { collection: (name: string) => ({ doc: (id: string) => ({ get: () => get(`${name}/${id}`) }) }) } as any;
const fetchPage = vi.fn();

const share = (path: string, host: string | undefined = 'ctchickens.com', query = '') => buildSharePage(db, { host, path, query });
const open = async (path: string, host?: string) => {
  const page = await share(path, host);
  if (!('html' in page)) throw new Error(`Redirected to ${page.redirect}`);
  return page.html;
};
const tags = (html: string) => {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const content = (selector: string) => page.querySelector(selector)?.getAttribute('content');
  return {
    title: page.title,
    ogTitle: content('meta[property="og:title"]'),
    description: content('meta[name="description"]'),
    ogDescription: content('meta[property="og:description"]'),
    image: content('meta[property="og:image"]'),
    url: content('meta[property="og:url"]'),
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  docs = { 'directory_members/hilltop-hens': member(), 'classifieds/abc': classified() };
  fetchPage.mockImplementation(async () => new Response(APP_PAGE));
  vi.stubGlobal('fetch', fetchPage);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('what a preview shows', () => {
  it('describes a listing, in the real app page', async () => {
    const html = await open('/directory/hilltop-hens');
    expect(tags(html)).toEqual({
      title: 'Hilltop Hens | CT Backyard Chickens',
      ogTitle: 'Hilltop Hens | CT Backyard Chickens',
      description: 'Supplier in Storrs, CT. Feed and bedding',
      ogDescription: 'Supplier in Storrs, CT. Feed and bedding',
      image: LOGO,
      url: 'https://ctchickens.com/directory/hilltop-hens',
    });
    expect(html).toContain('<div id="app"></div>');
    expect(html).not.toContain('private@example.com');
  });

  it('describes a classified', async () => {
    expect(tags(await open('/classified/abc/'))).toMatchObject({
      title: '5 hens | CT Backyard Chickens',
      description: 'For Sale in Storrs, CT. $5 each. Friendly',
      image: PHOTO,
      url: 'https://ctchickens.com/classified/abc',
    });
  });

  it('escapes text, and keeps "$" as it is', () => {
    const nasty = `</title><script>"a" & 'b'</script> $& $1 $' $$`;
    const html = addPreview(APP_PAGE, { title: nasty, description: nasty, image: null }, 'https://ctchickens.com/directory/a');
    expect(html).not.toContain('<script>"a"');
    expect(tags(html)).toMatchObject({ ogTitle: `${nasty} | CT Backyard Chickens`, description: nasty });
  });

  it('uses the logo, then a photo, then the default picture, and only from our own storage', async () => {
    const image = async (logoUrl: unknown, galleryUrls: unknown[] = []) => {
      docs['directory_members/hilltop-hens'] = member({ media: { logoUrl, galleryUrls } });
      return tags(await open('/directory/hilltop-hens')).image;
    };
    const standard = tags(APP_PAGE).image;
    expect(standard).toMatch(/^https:/);
    expect(await image(LOGO, [PHOTO])).toBe(LOGO);
    expect(await image(null, [PHOTO])).toBe(PHOTO);
    expect(await image(null)).toBe(standard);
    for (const unsafe of [
      'http://lh3.googleusercontent.com/a', 'https://evil.example/a.jpg', 'https://lh3.googleusercontent.com.evil.example/a',
      'https://lh3.googleusercontent.com@evil.example/a', 'javascript:alert(1)', '/hen.png', '', 5,
    ]) {
      expect(await image(unsafe)).toBe(standard);
    }
  });

  it('turns markdown into short plain text', async () => {
    expect(plainText('# Eggs\n\n- **Silkies** and _Marans_\n- [our page](https://example.com/a_b)  \n> `new` ~~old~~ snake_case'))
      .toBe('Eggs Silkies and Marans our page new old snake_case');
    docs['directory_members/hilltop-hens'] = member({ offerings: { description: 'Silkies 🐔 '.repeat(60) } });
    const { description } = tags(await open('/directory/hilltop-hens'));
    expect([...description!].length).toBeLessThanOrEqual(200);
    expect(description).toMatch(/(Silkies|🐔)…$/);
  });

  it('copes with a listing that has little in it', async () => {
    docs['directory_members/hilltop-hens'] = { profile: { businessName: 'Hilltop Hens', memberType: 'other' }, account: { status: 'published' } };
    const standard = tags(APP_PAGE);
    expect(tags(await open('/directory/hilltop-hens'))).toMatchObject({
      title: 'Hilltop Hens | CT Backyard Chickens', description: standard.description, image: standard.image,
    });
  });
});

describe('when there is nothing to show', () => {
  it.each([
    ['a missing listing', '/directory/nobody'],
    ['a missing classified', '/classified/nothing'],
    ['an unsafe ID', '/directory/a.b'],
    ['an ID that is too long', `/directory/${'a'.repeat(151)}`],
  ])('returns the app page unchanged for %s', async (_, path) => {
    expect(await open(path)).toBe(APP_PAGE);
  });

  it('returns the app page unchanged for anything not public', async () => {
    docs['directory_members/hilltop-hens'] = member({ account: { status: 'draft' } });
    expect(await open('/directory/hilltop-hens')).toBe(APP_PAGE);
    for (const over of [{ status: 'expired' }, { status: 'discarded' }, { expires_at: at(Date.now() - 1) }, { expires_at: undefined }]) {
      docs['classifieds/abc'] = classified(over);
      expect(await open('/classified/abc')).toBe(APP_PAGE);
    }
  });

  it('never reads drafts, or looks up an unsafe ID', async () => {
    for (const path of ['/directory/hilltop-hens', '/classified/abc', '/directory/a.b', '/draft_profiles/a']) await share(path);
    expect(get.mock.calls.flat()).toEqual(['directory_members/hilltop-hens', 'classifieds/abc']);
  });

  it('returns the app page unchanged when the lookup fails', async () => {
    get.mockRejectedValueOnce(new Error('unavailable'));
    expect(await open('/directory/hilltop-hens')).toBe(APP_PAGE);
  });

  it('does not wait for a lookup that hangs', async () => {
    vi.useFakeTimers();
    try {
      get.mockReturnValueOnce(new Promise(() => {}));
      const page = open('/directory/hilltop-hens');
      await vi.advanceTimersByTimeAsync(3000);
      expect(await page).toBe(APP_PAGE);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('getting the app page', () => {
  it('fetches it from the site that was asked', async () => {
    const html = await open('/directory/hilltop-hens', 'ct-chickens-staging.web.app');
    expect(fetchPage.mock.calls[0]![0]).toBe('https://ct-chickens-staging.web.app/index.html');
    expect(tags(html).url).toBe('https://ct-chickens-staging.web.app/directory/hilltop-hens');
    expect(tags(await open('/directory/hilltop-hens', 'ct-chickens.web.app')).url).toBe('https://ctchickens.com/directory/hilltop-hens');
  });

  it('redirects to the old-style address when it cannot', async () => {
    fetchPage.mockRejectedValueOnce(new Error('timeout'));
    expect(await share('/directory/hilltop-hens', undefined, '?utm_source=flyer')).toEqual({ redirect: '/?utm_source=flyer#/directory/hilltop-hens' });
    fetchPage.mockResolvedValueOnce(new Response('', { status: 500 }));
    expect(await share('/classified/abc')).toEqual({ redirect: '/#/classified/abc' });
    fetchPage.mockRejectedValueOnce(new Error('timeout'));
    expect(await share('//evil.example/a')).toEqual({ redirect: '/' });
  });

  it('redirects without fetching anything for an unknown host', async () => {
    for (const host of ['evil.example', 'ctchickens.com.evil.example', 'ctchickens.com:81', 'localhost:5000', '']) {
      expect(await share('/directory/hilltop-hens', host)).toEqual({ redirect: '/#/directory/hilltop-hens' });
    }
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('allows localhost only in the emulator', () => {
    expect(siteOrigin('localhost:5002')).toBeNull();
    vi.stubEnv('FUNCTIONS_EMULATOR', 'true');
    expect(siteOrigin('localhost:5002')).toBe('http://localhost:5002');
    expect(siteOrigin('localhost.evil.example')).toBeNull();
  });
});


describe('hosting rules', () => {
  it('sends only listing and classified addresses to the function', () => {
    const { rewrites } = JSON.parse(readFileSync('firebase.json', 'utf8')).hosting;
    // The first match wins. These rules only use "*" (one part of the path) and "**" (anything).
    const matches = (source: string, path: string) =>
      new RegExp(`^${source.replace(/\*+/g, (stars) => (stars === '**' ? '.*' : '[^/]+'))}$`).test(path);
    const target = (path: string) => {
      const rule = rewrites.find(({ source }: { source: string }) => matches(source, path));
      return rule.function?.functionId ?? rule.destination;
    };
    for (const path of ['/directory/hilltop-hens', '/classified/abc']) expect(target(path)).toBe('sharePreview');
    for (const path of ['/', '/directory', '/directory/hilltop-hens/edit', '/directory/hilltop-hens/flyer', '/classified', '/classified/new', '/inbox/abc']) {
      expect(target(path)).toBe('/index.html');
    }
  });
});
