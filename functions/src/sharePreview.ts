/**
 * Facebook reads a page's HTML without running it, so /directory/<slug> and
 * /classified/<docId> go through this: the normal app page, with that item's own title,
 * description and photo in the preview tags.
 */
import type { Firestore, Timestamp } from 'firebase-admin/firestore';
import { fetchImageSize, type ImageSize } from './imageSize';

const SITE_URL = 'https://ctchickens.com';
const STAGING_HOSTS = ['ct-chickens-staging.web.app', 'ct-chickens-staging.firebaseapp.com'];
const HOSTS = ['ctchickens.com', 'ct-chickens.web.app', 'ct-chickens.firebaseapp.com', ...STAGING_HOSTS];
const IMAGE_HOSTS = ['firebasestorage.googleapis.com', 'lh3.googleusercontent.com'];
const TIMEOUT_MS = 3000;
const MAX_DESCRIPTION_LENGTH = 200;

export const CATEGORY_LABELS: Record<string, string> = {
  iso: 'In Search Of',
  for_sale: 'For Sale',
  rehoming: 'Rehoming',
  hatching_eggs: 'Hatching Eggs',
};

export interface Preview {
  title: string;
  description: string;
  image: string | null;
  /** Facebook leaves the photo out of a link's first share unless it knows the size. */
  imageSize?: ImageSize | null;
}

/** Where to fetch the app page from, or null if the request didn't come through our hosting. */
export function siteOrigin(host: string | undefined): string | null {
  if (!host) return null;
  if (HOSTS.includes(host)) return `https://${host}`;
  if (process.env.FUNCTIONS_EMULATOR === 'true' && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return `http://${host}`;
  return null;
}

const collapse = (text: unknown) => (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim();

export function plainText(markdown: unknown): string {
  if (typeof markdown !== 'string') return '';
  return collapse(
    markdown
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images
      .replace(/<\/?[a-z][^>]*>/gi, ' ')
      .replace(/^\s*(#{1,6}|>|[-*+])\s+/gm, '') // headings, quotes and lists
      .replace(/\\([^\w\s])/g, '$1')
      .replace(/\*|`|~~|\b_+|_+\b/g, '')
  );
}

function shorten(text: string): string {
  const characters = [...text];
  if (characters.length <= MAX_DESCRIPTION_LENGTH) return text;
  const cut = characters.slice(0, MAX_DESCRIPTION_LENGTH - 1).join('');
  return `${cut.replace(/\s+\S*$/, '')}…`;
}

function safeImage(value: unknown): string | null {
  try {
    const url = new URL(value as string);
    return url.protocol === 'https:' && IMAGE_HOSTS.includes(url.host) ? url.href : null;
  } catch {
    return null;
  }
}

/** "Breeder in Torrington, CT. Silkies and eggs", or as much of it as there is. */
function describe(kind: string, place: string, details: string): string {
  const intro = kind && place ? `${kind} in ${place}` : kind || place;
  return shorten([intro, details].filter(Boolean).join('. '));
}

export function listingPreview(member: FirebaseFirestore.DocumentData | undefined): Preview | null {
  if (member?.account?.status !== 'published') return null;
  const title = collapse(member.profile?.businessName).replace(/\s*\([^)]*\)$/, '');
  if (!title) return null;
  const type = collapse(member.profile?.memberType);
  const pictures = [member.media?.logoUrl, ...(member.media?.galleryUrls ?? [])];
  return {
    title,
    // "Other" says nothing about the member.
    description: describe(
      type === 'other' ? '' : type.charAt(0).toUpperCase() + type.slice(1),
      collapse(member.profile?.town),
      plainText(member.offerings?.description)
    ),
    image: pictures.map(safeImage).find(Boolean) ?? null,
  };
}

export function classifiedPreview(classified: FirebaseFirestore.DocumentData | undefined): Preview | null {
  // The expiry job runs once a day, so an expired classified can still be marked active.
  const expiresAt = classified?.expires_at as Timestamp | undefined;
  if (classified?.status !== 'active' || !expiresAt || expiresAt.toMillis() <= Date.now()) return null;
  const title = collapse(classified.title);
  if (!title) return null;
  const details = [collapse(classified.price), plainText(classified.description)].filter(Boolean).join('. ');
  return {
    title,
    description: describe(CATEGORY_LABELS[classified.category] ?? '', collapse(classified.location), details),
    image: safeImage(classified.image_url),
  };
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function addPreview(html: string, preview: Preview, url: string): string {
  // A function, because "$" in a replacement string has a special meaning.
  const set = (page: string, tag: RegExp, value: string) =>
    page.replace(tag, (_match, start: string, end: string) => start + escapeHtml(value) + end);

  // Same format as src/composables/usePageTitle.ts.
  const title = `${preview.title} | CT Backyard Chickens`;
  let page = set(html, /(<title>)[^<]*(<\/title>)/, title);
  page = set(page, /(<meta property="og:title" content=")[^"]*(")/, title);
  if (preview.description) {
    page = set(page, /(<meta name="description" content=")[^"]*(")/, preview.description);
    page = set(page, /(<meta property="og:description" content=")[^"]*(")/, preview.description);
  }
  if (preview.image) {
    page = page.replace(/\s*<meta property="og:image:(width|height)"[^>]*>/g, ''); // the default picture's
    page = set(page, /(<meta property="og:image" content=")[^"]*(")/, preview.image);
    if (preview.imageSize) {
      const { width, height } = preview.imageSize;
      page = page.replace(/<meta property="og:image"[^>]*>/, (tag) =>
        [tag, `<meta property="og:image:width" content="${width}" />`, `<meta property="og:image:height" content="${height}" />`].join('\n    ')
      );
    }
  }
  return page.replace('</head>', () => `  <meta property="og:url" content="${escapeHtml(url)}" />\n  </head>`);
}

/** Firestore waits up to a minute by default, and people are waiting for the page. */
function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), TIMEOUT_MS);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function fetchAppPage(origin: string): Promise<string> {
  const response = await fetch(`${origin}/index.html`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The app page returned ${response.status}`);
  return response.text();
}

/** Returns the page to send, or the address to redirect to when the app page can't be fetched. */
export async function buildSharePage(
  db: Firestore,
  request: { host: string | undefined; path: string; query: string }
): Promise<{ html: string } | { redirect: string }> {
  const [, section, id] = request.path.match(/^\/(directory|classified)\/([\w-]{1,150})\/?$/) ?? [];

  // The homepage doesn't need this function, and the app opens the right page from there.
  const redirect = `/${request.query}${section ? `#/${section}/${id}` : ''}`;
  const origin = siteOrigin(request.host);
  if (!origin) {
    console.warn('[sharePreview] Unknown host', request.host);
    return { redirect };
  }

  const lookUp = async (): Promise<Preview | null> => {
    if (!section || !id) return null;
    const snap = await db.collection(section === 'directory' ? 'directory_members' : 'classifieds').doc(id).get();
    return section === 'directory' ? listingPreview(snap.data()) : classifiedPreview(snap.data());
  };
  const addImageSize = async (preview: Preview | null): Promise<Preview | null> =>
    preview?.image ? { ...preview, imageSize: await fetchImageSize(preview.image) } : preview;

  try {
    const [html, preview] = await Promise.all([
      fetchAppPage(origin),
      withTimeout(lookUp())
        .catch((error) => {
          console.error('[sharePreview] Lookup failed', request.path, error);
          return null;
        })
        .then(addImageSize),
    ]);
    if (!preview) return { html };
    const site = STAGING_HOSTS.includes(request.host!) ? origin : SITE_URL;
    return { html: addPreview(html, preview, `${site}/${section}/${id}`) };
  } catch (error) {
    console.error('[sharePreview] Could not get the app page', origin, error);
    return { redirect };
  }
}
