# Breed alerts

- **Recommendation:** later, once there are more listings
- **Effort:** medium, mostly breed matching and email consent
- **Depends on:** a shared breed list and more classifieds

## Why

Someone looking for a certain breed will gladly leave an email to hear when one turns up. Alerts bring back people who are ready to buy, which also helps the farms.

## What's blocking it

There were 3 classifieds on 2026-12-27. Most subscribers would hear nothing and forget they signed up.

## First version

- Leave an email and choose a breed. No account needed.
- Confirm by clicking a link in an email.
- Get an email when a matching classified goes live or a farm adds the breed.
- Unsubscribe with one click from any alert.

## Not included

- Text messages.
- Alerts by price or distance.

## Technical notes

- A `breed_alerts` collection that only the server can read, because it holds email addresses.
- Reuse Resend and the signed-link approach in `setLocalEmail` and `verifyLocalEmail`.
- Match on the shared breed list, including alternate names. Classifieds hold breeds only in their title and description today.
- Trigger on publishing a classified and on farm updates. Record what was sent so nobody gets the same alert twice.

## Risks

- **Signup abuse:** someone could enter other people's addresses. Require confirmation, limit requests and send nothing else until confirmed.
- Loose matching sends irrelevant emails, and people unsubscribe.
- Storing visitors' emails needs a privacy policy update.

## Ongoing work

Adding breed names that people search for and we don't recognize.

## Done when

- [ ] Nobody gets an alert without confirming first.
- [ ] Unsubscribing works without logging in.
- [ ] A new matching classified sends exactly one email per subscriber.
- [ ] Unconfirmed signups are deleted automatically.

## Open questions

- How many live classifieds should there be before we build this?
