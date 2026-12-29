# Photo contest

- **Recommendation:** build, after a trial round in the Facebook group
- **Effort:** medium, mostly voting and moderation
- **Depends on:** link-previews
- **Needed by:** hen-or-roo

## Why

People who enter want their friends to come and vote, so every entry can bring in new visitors. It is the idea most likely to attract people who don't already know the site.

## Trial round, no code

Run "Who has the weirdest hen in Connecticut?" as a post in the Facebook group. Photos go in the comments, reactions count as votes, and the winner is featured on the homepage. Ask permission before using anyone's photo on the site. Build the contest page only if the round gets a good response for the group.

## First version

- One themed contest a month: about a week to enter, then a week to vote.
- **Login to enter, no login to vote.** Voters are the new visitors, and a login wall would turn many away.
- One entry per person per contest: a photo, the bird's name and a short caption.
- Every entry has its own share link with its photo in the preview.
- **Votes choose five finalists and the admin picks the winner.** Voting without login is easy to cheat, so votes alone shouldn't decide it.
- After voting, invite the visitor to enter their own bird.
- The winner gets a homepage feature and a badge.

Theme ideas: weirdest hen, worst molt, ugliest egg, grumpiest broody, best rooster glare, fanciest coop, kids and chickens (posted by a parent).

## Not included

- A printed calendar. Decide after three contests, but save photos large enough for one from the start.
- Cash prizes.
- Approving each entry by hand.

## Technical notes

- **Collections:** `contests`, `contest_entries`, and `contest_votes`, which only the server can read or write.
- **Functions:** `castVote`, `reportEntry`, and a scheduled job that closes contests.
- **Routes:** `/contest`, `/contest/:id` and `/contest/:id/entry/:entryId`. Entry links need their own link-previews rewrite.
- **Entry rules:** the owner creates it, fields are fixed, votes start at zero and the image path contains the owner's user ID. The `draft_classifieds` create rule in `firestore.rules` is a good template.
- **Voting:** use a callable protected by App Check, with a device ID and a loose limit per network. Do not turn on Firebase anonymous login: `isSignedIn()` in `firestore.rules` would treat those visitors as members.
- **Photos:** reuse the upload and cleanup flow in `NewClassifiedView.vue`. Add a Storage rule for the new folder, and add the folder to `verifyUploadedImage`, which only checks `profiles/` and `classifieds/`.
- **Photo size:** `compressImage` shrinks to 1200px by default, too small for a good full-page print. Keep a larger copy.
- **Moderation:** entries go live at once. Several anonymous reports, or one from a logged-in member, hide an entry until an admin checks it. Entries an admin has approved stay up.
- Keep exact vote and report limits in private config, not here. This repo is public.

## Risks

- Vote stuffing. The finalist rule and rate limits reduce the damage but won't stop it.
- An offensive photo could be visible until it is reported.
- `LegalView.vue` has no photo-use terms. Add them, and update the privacy policy, before taking entries.
- Facebook's in-app browser may count as a second device.

## Ongoing work

Choose a theme, post it to the group, check reports and pick the winner each month.

## Done when

- [ ] Someone without an account can open a shared entry and vote in a couple of taps.
- [ ] A second vote from the same browser is refused.
- [ ] A logged-in member can enter once, and can delete their entry.
- [ ] Reported entries reach an admin queue and can be restored.
- [ ] Contests open and close on schedule.
- [ ] Photo-use terms are live and agreed to when entering.
- [ ] Rules tests cover fake votes, second entries and someone else's image path.

## Open questions

- What counts as a good enough trial round to start building?
- Should verified farms get anything extra, such as a link to their farm beside the entry?
