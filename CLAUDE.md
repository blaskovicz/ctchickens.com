# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Development (run both in parallel)
npm run emulate        # Start Firebase emulators (Auth :9099, Firestore :8080, Storage :9199, UI :4000)
npm run dev            # Start Vite dev server at :5173

# Seeding / persisting emulator data
npm run emulate:seed         # Seed emulators with test data
npm run emulate:persist      # Start emulators and persist state to seed-data/
npm run emulate:export       # Export current emulator state to seed-data/

# Build & preview
npm run build          # vue-tsc type check + Vite build → dist/
npm run preview        # Preview production build

# Tests
npm run test                          # Run all Vitest tests
npm run test -- ContactButton.spec.ts # Run a single test file
npm run test -- --grep "test name"    # Run matching tests
```

## Architecture

**Vue 3 SPA** backed by **Firebase** (Firestore, Auth, Storage, Cloud Functions). Page addresses are plain paths (`createWebHistory`), and Firebase Hosting serves `index.html` for them.

### Firebase Collections

| Collection | Purpose |
|---|---|
| `directory_members` | Published breeder listings |
| `draft_profiles` | Unpublished drafts owned by users |
| `draft_profile_history` | Snapshot written each time a draft is published |
| `users` | User accounts & metadata (incl. `isAdmin`, `fcmTokens`) |
| `inquiry_threads` | Messaging threads (inquiry, support, peer) |
| `inquiry_threads/{id}/messages` | Individual messages — subcollection, NOT a top-level collection |
| `memberships` | Private, keyed by farm slug: plan, `paidThrough`, and a log of payments and verification changes. Admin read; written only by `updateMembership` and `sweepMembershipReminders` |
| `flocks` | Members' saved hens, keyed by user ID. Owner and admin read; written only by `tendFlock` and `hideHen` |
| `hen_boards/{YYYY-MM}/hens` | That month's hen leaderboard: who ("Ann B.", from their Facebook login when they join), their hens and eggs. Public, so it has no user IDs. Written only by `tendFlock` and `hideHen` |
| `claim_requests` | Pending ownership claims for listings |
| `classifieds` | Live classified listings (active, expired, discarded) |
| `draft_classifieds` | Pending classifieds awaiting admin review |
| `draft_classified_history` | Review records for classifieds (approved / rejected) |

### State Management (`src/store/index.ts`)

Vuex store with these key state slices:
- `breeders[]` — all published listings
- `myDrafts[]` — current user's draft listings
- `user` / `userData` — Firebase Auth user + user Firestore doc
- `authReady` — guards rendering until auth is initialized

Key actions: `initAuth`, `loginWithFacebook`, `fetchDirectory`, `fetchBreeder(slug)`, `createDraftListing`, `fetchMyDrafts`, `fetchActiveClaims`.

Key getters: `isLoggedIn`, `isAdmin`, `myBreeders`, `featuredBreeder`, `suggestedClaim`, `ownedSlugs`.

### Content Lifecycle

**Breeder profiles:**
1. User creates a **draft** in `draft_profiles` via `BreederSignupView`
2. Admin or owner publishes it → snapshot written to `draft_profile_history`, listing moved to `directory_members`
3. Published listings are publicly visible; drafts are only visible to the owner

**Classifieds:**
1. User submits → `draft_classifieds`
2. Admin approves or rejects → record written to `draft_classified_history`
3. On approval → document moved to `classifieds` with `status: 'active'` and a 30-day `expires_at`
4. Lifecycle: active → expired (daily sweep) or discarded (owner/admin action)
5. Owners can renew within the renewal window; verified farm owners get 3 renewals vs 1 for freemium

**User tiers** (classifieds capacity):
- `freemium` — 2 active or pending listings
- `premium` — 10 active or pending listings (requires a verified `directory_members` listing)

### Cloud Functions (`functions/src/index.ts`)

All functions run in `us-east1`. Email is sent via **Resend** (`RESEND_API_KEY` secret).

**Firestore triggers:**
- `onDraftProfileCreated` — emails admin when a new draft profile is submitted
- `onDraftProfilePublished` — emails owner when their listing goes live
- `onDirectoryMemberUpdated` — emails new owner when a claim is approved
- `onInquiryThreadCreated` — emails participants on first contact (inquiry, support, peer)
- `onDraftClassifiedCreated` — emails admin + submitter when a classified is submitted
- `onDraftClassifiedReviewAction` — publishes or rejects a classified; emails owner
- `onClassifiedAction` — handles `renew` and `discard` actions on classifieds
- `onInquiryMessageWritten` — copies the latest message's sender and read status onto its thread (`lastSenderUid`, `lastMessageRead`, `lastMessageAt`), so the chat list can show Sent/Read

**Scheduled jobs:**
- `sweepExpiredClassifieds` — daily: expires overdue listings, sends 7-day warnings, cleans up old Storage images
- `sweepExpiredFarmImages` — daily: deletes orphaned profile images from Storage
- `sweepMembershipReminders` — daily at 10am: emails and support-chats owners 30 days before their membership is due, on the day, and 23 days after. `memberships/{slug}.reminders` stops repeats
- `sweepUnreadThreadNotifications` — every 30 min: emails participants with unread messages that went quiet >2 hours ago

**Callable functions:**
- `adminSendEmail` — bulk email sender (admin only); supports welcome, claim-reminder, verification-nudge, announcement templates; announcements can also be posted to each recipient's support thread (`alsoChat`)
- `updateMembership` — admin only: record a payment, comp, import, remove verification, or undo the latest entry; sets `account.isVerified` and `account.memberSince` on the listing. A new payment with `thankYou: true` also thanks the owner by email and support chat (`paymentThankYou.ts`), noted on its log entry. Date rules live in `src/shared-membership.ts`
- `getMemberships` — owner or admin: plan, due date and payments for the given farm slugs, without the private notes. Owners can't read `memberships` directly. Feeds the farm page membership card (`FarmMembership.vue`) and My Farms on `/profile`
- `setLocalEmail` / `verifyLocalEmail` — HMAC-verified local notification email flow for users without a Facebook email
- `tendFlock` — everything a member does with their saved hen (`save`, `care`, `collect`, `joinBoard`, `leaveBoard`). The browser says what they did; the rules in `src/shared-flock.ts` decide, in one transaction, and the whole flock comes back. A new feature is a new action, not a new function. Logic in `functions/src/henFlock.ts`
- `hideHen` — admin only: takes a hen off the leaderboard and keeps her off. To undo it, set `board.hidden` to false on her flock in the console. She's back with her next egg, or right away if her owner leaves the board and joins again
- `initiatePeerThread` — finds or creates a peer-to-peer thread; runs server-side because client rules forbid cross-user reads
- `cloneExpiredClassified` — re-lists an expired classified as a new active listing

**HTTPS functions:**
- `sharePreview` — public: Hosting sends `/directory/:slug` and `/classified/:docId` here. Returns the site's own `index.html` with that item's title, description and photo in the preview tags, because Facebook doesn't run JavaScript. If it can't fetch the page, it redirects to the `/#/` address, which is static. Logic in `src/sharePreview.ts`. To remove it, take the rewrites out of `firebase.json` and promote production first

**Identity trigger:**
- `verifyFacebookEmailOnCreate` — blocking function that sets `emailVerified: true` for Facebook OAuth users at creation time (Facebook omits the OIDC claim)

### Routing (`src/router/index.ts`)

```
/                      → HomeView
/directory             → DirectoryView
/directory/:slug       → BreederProfileView
/directory/:slug/edit  → BreederEditView
/directory/:slug/flyer → FarmFlyerView (printable flyer with QR code)
/get-listed/:slug?     → BreederSignupView
/classified            → ClassifiedsView
/classified/new        → NewClassifiedView
/classified/:docId     → ClassifiedDetailView
/inbox/:threadId?      → InboxView
/admin/inbox           → AdminInboxView
/admin/email           → AdminEmailView
/admin/memberships     → AdminMembershipsView
/admin/activity        → AdminActivityView (read-only; built from existing records in src/activity.ts; filters are in the query, e.g. ?show=ad-posted&from=2027-01-01&to=2027-01-31&photo=1&one=1)
/profile               → UserProfileView
/verify-email          → VerifyEmailView (HMAC token from email link)
/resources             → ResourcesView
/legal                 → LegalView
(anything else)        → NotFoundView
```

**Old links:** addresses used to look like `/#/directory/<slug>`, and emails, push messages and chats already sent still contain them. Build new ones with `siteLink` in `functions/src/siteLinks.ts` (`{{siteLink "/inbox"}}` in email templates). `src/composables/useOldLink.ts` translates them, both before the router starts and in `router.beforeEach`. Verification emails use `/verify-email#uid=...` on purpose: the browser never sends what follows a `#`, so the email address and token stay out of server logs.

**Titles:** every route has a `meta.title`. Pages that show one item use `usePageTitle` to show its name.

### Pet Hen (`src/shared-hen.ts`, `src/shared-flock.ts`, `src/composables/usePetHen.ts`, `src/components/PetHen.vue`, `src/components/HenCard.vue`)

A hen walks along the bottom of the browsing pages once per visit, or every few minutes once someone keeps her. Tap her to name, feed, water and pet her; she lays up to one egg a day, in the color her breed lays (`src/henBreeds.ts`). Logged out, or until a member saves her, she lives in `localStorage` (`pet-hen`), so each device has its own hen. Saves have a version (`SAVE_VERSION`): code must never save over a newer one, and must keep breeds, egg colors and fields it doesn't know. Her rules (hunger, waits, laying, age) are in `src/shared-hen.ts`, which is copied into Cloud Functions like `shared-membership.ts`: pass the time, the day and random numbers in, and use nothing from the browser. `PetHen.vue` is the hen out on the page, `HenCard.vue` is her card, and `HenBoard.vue` is the month's leaderboard on the back of it, which isn't linked anywhere else on purpose.

**Saved to an account,** the server decides everything and the browser only draws: `useHenAccount.ts` reads `flocks/{uid}` and sends what the member did to `tendFlock`, whose rules are in `src/shared-flock.ts`. An account has one hen, copied from a browser when the member taps the button and never merged. `usePetHen` hides which of the two is showing. "Not loaded", "no hen" and "not logged in" are different states; never show the browser's hen because the account's failed to load. What comes next is in `specs/` (`hen-coop`).

**Deleting an account** by hand: delete the login, then `hen_boards/{month}/hens/{board.id}` for each month in the flock's `months`, then `flocks/{uid}`. A login can keep working for up to an hour, so check the next day that no flock came back.

All her code loads in its own files after the page is ready, through `src/composables/useLazyHen.ts`; import nothing else of hers from code that loads with the page. Her pages are listed there in `BROWSING_PAGES`: keep her off the inbox, forms, the flyer and admin. Once kept, she's in the top bar; until then a footer link opens her card.

### Key Types (`src/types.ts`)

**`Breeder`** — flattened store-side type used in `breeders[]` state. Fields of note:
- `id` — doubles as the URL slug
- `ownerUid` — links to Firebase Auth UID
- `status: 'published' | 'draft'`
- `verified` — admin-verified badge
- `founding_breeder` — week number for rotating featured breeder algorithm

**`FirestoreMember`** — mirrors the raw shape of `directory_members` / `draft_profiles` documents (nested `profile`, `offerings`, `media`, `account` sub-objects).

**`Classified` / `DraftClassified`** — mirror `classifieds` and `draft_classifieds` documents respectively.

**`InquiryThread`** — mirrors `inquiry_threads` documents. Tracks `unreadCount: Record<uid, number>` and `lastNotifiedAt: Record<uid, Timestamp>`.

**`InquiryMessage`** — mirrors the `messages` subcollection documents. Includes optional moderation fields (`flaggedByUid`, `adminReviewStatus`).

**`ClassifiedCategory`** — `'iso' | 'for_sale' | 'rehoming' | 'hatching_eggs'`

**`UserTier`** — `'freemium' | 'premium'` with limits defined in `TIER_LIMITS`.

### Known Issue: Facebook Login on Android

Android's App Links feature hands off `m.facebook.com` OAuth URLs to the Facebook native app, which silently fails — the redirect returns no user and auth never completes.

**Device-level fix (the only reliable workaround):** In the Facebook app, go to Settings → Media & Contacts (or Browser) → disable "Open links in Facebook" / "Links open externally". This forces OAuth through the system browser where it completes normally.

There is no code-level fix. `signInWithPopup` has the same problem (popup tab also gets intercepted). Chrome 137+ Custom Tabs may eventually resolve this at the browser level.

### Firebase / Emulator Setup

`src/firebase.ts` reads `VITE_*` env vars. Set `VITE_APP_USE_EMULATOR=true` in `.env` to connect to local emulators instead of production Firebase. See `.env.sample` for all required vars.

**FCM (push notifications) is not emulated.** The emulator suite has no FCM service. However, the Functions emulator makes real outbound network calls, so a locally-running function can call the real FCM API. Browser permission + token registration also works on `localhost` with real Firebase credentials.

### Testing

- Framework: **Vitest** with jsdom environment
- Setup file: `src/__tests__/setup.ts` — registers Bootstrap-Vue-Next globally, mocks `useToast`
- Helpers: `src/__tests__/test-helpers.ts`
- Test types: component unit tests (`src/components/__tests__/`), composable tests (`src/composables/__tests__/`), Firestore security rule tests (`security_rules.spec.ts`), and flow/integration tests (`src/__tests__/flows/`)
