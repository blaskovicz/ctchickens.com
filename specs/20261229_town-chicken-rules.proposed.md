# Town chicken rules

- **Recommendation:** try 20-30 towns first
- **Effort:** small code, large research
- **Depends on:** nothing

## Why

"Can I keep chickens in my town?" is one of the first questions a new keeper has, and Connecticut's 169 towns answer it differently. Good answers could be the site's best long-term source of search traffic. Today the Resources page only says to check with your town hall.

## First version

- One page per town for 20-30 towns: allowed or not, flock limit, roosters, setbacks, lot size and permits.
- Every page shows its **source, the date it was last checked** and a way to report a mistake.
- Nearby farms from the directory on each page.
- An index page listing the towns covered.

## Not included

- All 169 towns. Expand only if the trial brings in search visits.
- Legal advice. Each page says to confirm with the town.

## Technical notes

- Keep the rules in one data file in the repo. No collections or security rules are needed.
- Generate real HTML files into `dist` at build time. Firebase serves existing files before applying rewrites, so these pages need no router changes.
- Add a real `sitemap.xml` and `robots.txt`. Both currently return the homepage.
- Farm towns are free text, including village names and places outside Connecticut. Matching nearby farms needs a small lookup table.

## Research

- We found no public town-by-town dataset.
- [UConn Extension's guide](https://extension.uconn.edu/publication/permitting-regulating-backyard-chickens/) draws on statewide research by WestCOG, but covers only a few towns in detail. **Ask WestCOG for the underlying data before researching by hand.**

## Risks

- Wrong or outdated information could cost someone their flock. Don't publish a town without a source.
- Search traffic takes months to show up.

## Ongoing work

The heaviest of all these ideas: rules change, and each town needs rechecking.

## Done when

- [ ] 20-30 town pages are live, each with a source and checked date.
- [ ] The pages can be read with JavaScript turned off.
- [ ] The sitemap is submitted to Google Search Console.
- [ ] Mistake reports reach the admin.

## Open questions

- Which towns first? Those with the most listed farms, or the most people?
- How often should each page be rechecked?
