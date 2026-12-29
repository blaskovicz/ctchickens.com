# Chick calendar

- **Recommendation:** ask farms in January, then decide
- **Effort:** small to medium
- **Depends on:** farms committing dates

## Why

In spring, buyers want to know who has which chicks and when. No single place answers that for Connecticut. It would also give verified farms something useful for their membership.

## Before building

Send verified farms an announcement in January asking whether they would post hatch or pickup dates. **Build only if about 10 farms commit.** An empty calendar is worse than none.

## First version

- Verified farms add a date, breed, rough quantity and note.
- A public list of upcoming dates that can be filtered by breed.
- Each entry links to the farm's page, where buyers can message them.
- Past dates disappear on their own.

## Not included

- Reservations, deposits or payments.
- Posting by unverified farms.

## Technical notes

- A `hatches` collection that verified owners write to directly. Farm profile edits go through admin publishing, which would create a bottleneck here.
- Rules check that the person owns the farm and that it is verified. `isVerifiedOwner` in `storage.rules` does the same check for photos.
- Use a fixed breed list with an "other" option. Breeds aren't stored as structured data anywhere today.
- The January message can use the existing announcement template in `adminSendEmail`.

## Risks

- Too few entries, especially in the first year.
- Hatch dates slip. Make them easy to edit and label them as estimates.

## Ongoing work

Reminding farms each season.

## Done when

- [ ] A verified owner can add, edit and remove dates without admin help.
- [ ] Visitors can filter by breed without logging in.
- [ ] Unverified farms can't post, and the page tells them how to get verified.
- [ ] Rules tests cover ownership and verification.

## Open questions

- Should hatching eggs and started pullets be included?
