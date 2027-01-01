# Specs

One file per idea, from proposal to finished work. **This repo is public**, so leave out member data, private business numbers and exact anti-abuse limits.

## File names

`YYYYMMDD_<name>.<status>.md`, for example `20261229_photo-contest.proposed.md`

- **Date:** the day the spec was written. It never changes.
- **Name:** lowercase words joined with hyphens. It never changes.
- **Status:** one of the values below.

| Status | Meaning |
|---|---|
| `proposed` | Written down, not decided |
| `pending` | Approved, not started |
| `in_progress` | Being built |
| `done` | Live in production |
| `deferred` | Not now. The spec says what we're waiting for |
| `rejected` | Decided against. Kept so we remember why |

## Changing a status

1. Rename the file, for example:

   ```bash
   git mv specs/20261229_photo-contest.proposed.md specs/20261229_photo-contest.pending.md
   ```

2. Update its row in the table below.
3. If it was deferred or rejected, add a line to the spec saying why.

Do this in the same pull request as the work when there is one. Production hosting is promoted separately from merging, so mark a spec `done` only once it is live.

Specs refer to each other by name, such as `photo-contest`, not by link, so renaming a file breaks only the link in this table.

## Current specs

In suggested order. The recommendation is advice; the status is what has been decided.

| # | Spec | Status | Recommendation | Effort |
|---|---|---|---|---|
| 1 | [clean-urls](20261229_clean-urls.done.md) | done | Live since 2026-12-29 | Small to medium |
| 2 | [link-previews](20261229_link-previews.done.md) | done | Live since 2026-12-29 | Small to medium |
| 3 | [photo-contest](20261229_photo-contest.proposed.md) | proposed | Build after a trial in the Facebook group | Medium |
| 4 | [hen-or-roo](20261229_hen-or-roo.proposed.md) | proposed | Build after the contest, reusing its code | Small after the contest |
| 5 | [egg-log](20261229_egg-log.proposed.md) | proposed | Build a browser-only version | Small |
| 6 | [hen-flock](20270101_hen-flock.proposed.md) | proposed | Build a small version and release it quietly | Medium |
| 7 | [hen-coop](20270101_hen-coop.proposed.md) | proposed | After hen-flock, if people come back. Open it small | Medium, then bit by bit |
| 8 | [town-chicken-rules](20261229_town-chicken-rules.proposed.md) | proposed | Try 20-30 towns | Small code, large research |
| 9 | [chick-calendar](20261229_chick-calendar.proposed.md) | proposed | Ask farms in January, then decide | Small to medium |
| 10 | [breed-quiz](20261229_breed-quiz.proposed.md) | proposed | Later | Small to medium |
| 11 | [breed-alerts](20261229_breed-alerts.proposed.md) | proposed | Later | Medium |
| 12 | [flock-map](20261229_flock-map.proposed.md) | proposed | Skip | Medium |
| 13 | [coop-tour](20261229_coop-tour.proposed.md) | proposed | Skip | Large |

## Writing a new spec

Keep it to about a page: why, the first version, what's not included, technical notes, risks, ongoing work, how we'll know it's done and open questions. Drop any section that has nothing to say.
