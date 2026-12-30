# Clean URLs and page titles

- **Effort:** small to medium, mostly testing
- **Depends on:** nothing
- **Needed by:** link-previews
- **Ships in:** the same pull request as link-previews

## Why

Pages live behind a `#`, such as `/#/directory/<slug>`. That is a holdover: hash routing was added in March 2026, and the site moved to Firebase Hosting in May 2026. `firebase.json` already sends every path to the app, so nothing needs the `#` now.

It costs us three things:

- **Sharing:** Facebook drops everything after the `#`, so a link copied from the address bar points to the homepage.
- **Search:** search engines generally treat the whole site as one page.
- **Titles:** every page has the same browser tab title.

Each new feature adds more `#` links to keep working, so this is easier now than later.

## First version

- Every page uses a normal address, such as `/directory/<slug>` and `/classified/<docId>`.
- Every old `/#/...` link still opens the right page, including links in emails, chats and notifications already sent.
- Every page has its own title.
- Unknown addresses show a "Page not found" page. Today they show the homepage.

## Not included

- Facebook preview images and text. See link-previews.
- A sitemap. It can follow once the new addresses are live.
- Server-side rendering.
- Changing the `/#/` links in emails, templates and push messages. They keep working, and functions deploy before production hosting is promoted.
- Fixing notification clicks while the site is already open. That is broken today for reasons unrelated to the router and needs its own fix.

## Router

- `src/router/index.ts`: replace `createWebHashHistory` with `createWebHistory`.
- Redirect `/index.html` to `/`. Add a catch-all route with a small `NotFoundView.vue`. The HTTP status stays 200.
- **Chunk-load errors:** the handler reloads to `'/#' + to.fullPath`. Use `window.location.assign(to.fullPath)`, limited to one attempt per path so stale HTML can't cause a reload loop.

## Old links

One pure function turns an old address into a new one. It runs where `openPlainFarmLink()` runs now, before the router is created, and again in `router.beforeEach` for links followed while the site is open. In the guard it replaces the history entry, so Back works.

- Act only when the hash starts with `#/`, whatever the path. Leave anchors such as `#directory-results` alone.
- Merge a query before the `#` with one after it. On duplicates the one after wins, so no value becomes a list.
- Keep a second `#anchor` if there is one.
- Accept only same-origin paths that don't start with `//`, including after backslashes are normalized. Anything else goes to `/`. An unsafe value passed to `replaceState` throws and would stop the app loading.
- **Verification links carry an email address and a token.** Behind the `#`, those never reach server logs. Turn `/#/verify-email?uid=...` into `/verify-email#uid=...`, not into a query. The router then takes them out of the address, from the fragment or a query, before the page opens, and passes them to `VerifyEmailView.vue` through the browser's history state. Clearing them in the view would be too late, because tracking may already have run.
- Keep generating verification links with `/#/`, for the same reason.
- Page-view tracking must never send that email address or token. Today it does, through `to.fullPath`. Send only the path for that page.

Remove `openPlainFarmLink` from `src/composables/useFarmLink.ts`, which does the reverse. `farmLink` and `farmQrLink` already produce the right addresses.

## Page titles

- Format: "<page> | CT Backyard Chickens". The homepage is "Connecticut Backyard Chickens | Local Breeders, Classifieds & Resources", in `index.html` (`<title>` and `og:title`) and `usePageTitle.ts`.
- Fixed pages take theirs from the route, set in `router.afterEach`. Skip this when only the query or anchor changed, except on first load, so a listing's title isn't reset.
- Listing, flyer and classified pages show a generic title until the data loads, then the item's name, or "not found". Set it with a watcher that stops when the view closes, so late data can't title the wrong page.
- Private pages (inbox, profile, admin, edit, get-listed, verify-email) use fixed titles with no names or draft details.

## Browser caching

- The no-cache rule in `firebase.json` covers only `/index.html`. `/directory/<slug>` is cached for an hour, so people could keep an old build after a deploy.
- Add a header rule for every path without a file extension: `{"regex": "^[^.]*$", "headers": [{"key": "Cache-Control", "value": "no-cache"}]}`. `/assets/**` stays cached long-term.

## Other places to update

- `src/firebase-messaging-sw.ts`: falls back to `/#/inbox`.
- `scripts/lib/featured-card.cjs`: prints a `/#/` address on the weekly card, and says it must stay. Edit this file, not the generated copy in `functions/src`. `/directory/<slug>` already works in production, so the card can switch now.
- `CLAUDE.md` and `PUSH_NOTIFICATIONS.md`: describe hash links.
- Tests that use `createWebHashHistory`. Keep the `/#/` cases in `useMessageRenderer.spec.ts`, since old messages still contain them.

## Risks

- **Facebook login** leaves the site and returns to the page the person was on. The registered login address, `/__/auth/handler`, doesn't change, but this needs testing on real phones.
- **Rollback:** once people share the new addresses, going back to the `#` would break those links unless we translate them.

## Done when

Checked before merging:

- [x] Every route opens directly, and survives a refresh.
- [x] Old `/#/` links open the right page, both in a new tab and with the site already open. Back still works.
- [x] QR code links open the right listing and keep their `utm_*` tags.
- [x] Old verification links still work, and their email address and token never appear in the query or in tracking.
- [x] Directory tag filters and in-page anchors still work.
- [x] Each page shows its own title, including when moving from one listing to another.
- [x] Unknown addresses show "Page not found".

Checked by a person on staging, before promoting to production:

- [x] Facebook login from a listing page works on a real iPhone.
- [ ] The same on a real Android phone and a desktop.
- [ ] A notification clicked with the site closed opens the right thread.
- [ ] A verification email sent before the change still works.
- [ ] A printed QR code opens the right listing.
