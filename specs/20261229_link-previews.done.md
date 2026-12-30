# Link previews

- **Effort:** small to medium
- **Depends on:** clean-urls
- **Needed by:** photo-contest, hen-or-roo
- **Ships in:** the same pull request as clean-urls

## Why

Every ctchickens.com link shared on Facebook shows the same homepage title and picture. Checked on the live site on 2026-12-29: `/directory/<slug>` returns the homepage's `og:title` and `og:image`. Facebook reads the HTML without running our JavaScript, and `firebase.json` sends every path to the same `index.html`.

Fixing this improves every directory link members share, and contest links are not worth sharing without it.

## First version

- `/directory/<slug>` and `/classified/<docId>` return the normal app page with that listing's own title, description and photo in the preview tags. There is normally no redirect and no new address.
- Links already shared or printed get the preview too.
- Links copied from the address bar work, not only ones from the Share button.
- Active classifieds get a Share button.
- The preview image is the listing's logo, then its first gallery photo, then the default picture. **49 of 66 published listings had neither on 2026-12-27**, so most will show the default picture beside their own name and description.

## Not included

- Designed preview cards, like the weekly Featured Member post. With so many listings missing photos, this is the best next step.
- Previews for inbox, profile, admin, flyer and edit pages.

## The function

- One HTTPS function, `sharePreview`, in `us-east1`, public, GET and HEAD only, `maxInstances: 10`. No App Check, because Facebook can't send it. Don't keep an instance always running.
- Keep the logic in testable helpers in `functions/src/sharePreview.ts`.
- **Getting the app page:** staging and production share functions but can be on different builds. Fetch `/index.html` from the site that was asked, with a 3-second limit, then replace the tags. That file is static, so there is no loop.
- **Which site:** read `x-forwarded-host`; the plain host is the function's own. Allow exact matches only: `ctchickens.com`, and the `web.app` and `firebaseapp.com` hosts of `ct-chickens` and `ct-chickens-staging`. Allow localhost only in the emulator.
- **If the app page can't be fetched or the host is unknown:** redirect to `/<query>#/directory/<slug>`, or the classified equivalent. The homepage is static, and the old-link translation opens the right page. Use a relative address, built only from a known path and a validated ID.
- **If the item is missing, not public or can't be looked up within 3 seconds:** return the app page unchanged. The app decides what to show.
- **Caching:** send `Cache-Control: private, no-cache`. A saved copy could name files that a deploy has removed. At our traffic the cost is still expected to be about nothing.

## What it may show

- IDs must match `/^[\w-]{1,150}$/`.
- **Listings:** `directory_members/<slug>`, only when `account.status` is `published`. Use the business name without the owner's name in parentheses, the town, `memberType` and the description. Never output the contact email.
- **Classifieds:** `classifieds/<docId>`, only when `status` is `active` and `expires_at` is in the future. The expiry job runs once a day, so status alone isn't enough.
- Never read the draft collections. The function bypasses security rules, so these checks are the only protection.
- **Images:** accept only `https` addresses on `firebasestorage.googleapis.com` or `lh3.googleusercontent.com`. Treat anything else as missing.
- **Photo size:** Facebook leaves the photo out of a link's first share unless the tags give its size. Read it from the first 64 KB of the file, within 2 seconds, and remember it. If that fails, leave the size out. Added after launch, when a first share in Messenger had no photo.
- **Text:** remove markdown, collapse spaces, shorten to about 200 characters, then escape `& < > " '`. Insert it with a replacer function, because some descriptions contain `$`.
- Don't call everyone a farm. Members can also be breeders, hobbyists, suppliers or hatcheries.
- Use the title format from clean-urls, for both `<title>` and `og:title`.
- Set `og:url` to the listing's address without its query: the staging host on staging, `https://ctchickens.com` everywhere else.

## Hosting rules

In this order, above the `**` catch-all:

1. `/classified/new` goes to `/index.html`.
2. `/directory/*` goes to the function.
3. `/classified/*` goes to the function.

`*` matches one path segment, so `/directory/<slug>/edit` and `/directory/<slug>/flyer` stay static.

## Deploying

- **Staging must wait for functions.** They deploy in parallel today, and staging usually finishes first. If the function doesn't exist yet, the hosting tool writes the wrong kind of rule. Change `deploy-staging` in `.github/workflows/deploy.yml` to need `deploy-functions`.
- **Pull request previews** are deployed before the function exists. Remove the function rules from `firebase.json` in that job. Previews then test clean URLs, but not link previews.
- **Production** copies staging, so it needs no change.
- **To undo this later:** remove the hosting rules and promote production first, then delete the function. Deleting its code deletes the function on the next merge, while production still points at it.

## Risks

- **The function becomes part of opening a listing.** Direct visits, refreshes and QR scans of these two addresses go through it. A failed lookup is harmless, but if the function is down those visits fail. Moving around inside the site is unaffected.
- **Slow first visit:** after a quiet spell, the first visitor may wait a few seconds. Avoid loading heavy code the function doesn't need.
- **`x-forwarded-host` isn't documented.** Production does send it (checked on 2026-12-29). If that ever stops, links still open the right page through the redirect, without a preview.
- **Facebook caching:** Facebook remembers old previews. Links shared before the change may need a refresh in its Sharing Debugger.

## Done when

Checked before merging:

- [x] Tests cover escaping, `$` in text, missing and unpublished items, expired classifieds still marked active, unsafe images, a failed lookup, a failed page fetch and an unknown host.
- [x] A test runs the replacement against the real `index.html`, so changing its tags can't silently break previews.
- [x] The hosting rules send each address to the right place in the emulator.
- [x] The Share button appears only on active classifieds.

Checked by a person on staging, before promoting to production:

- [x] A listing and a classified opened directly load correctly and have their own preview tags in the page source.
- [x] Both show the right title and picture in Facebook's Sharing Debugger.
- [x] After promoting, repeat both checks on production.
