# 2026-12-08 - Mail sheet tab fixes (MAZER-MSG-005 items 1 and 2)

- WHAT changed:
  - `src/ui/mail/mailSheet.ts`: `render()` pushes `list` into the segmented control (`setSelectedValue`), so a tap on Help keeps Help checked. The control is deliberately controlled (pinned by `dom-settings-primitives.test.ts`), so the fix is in the owner of the state, not the shared control.
  - `src/ui/mail/mail.css`: with the tabs drawn the sheet has one height (`min(100%, 520px)`), so the head no longer jumps between the Updates and Help lists.
- WHY it changed: both only bite with `showHelpList` on, which stays OFF in the shipped default; no user-visible change today, so no update entry.
- Evidence: `tests/ui/mail/mail-sheet-dom.test.ts` (new tab and CSS tests; the tab test failed before the fix); emulated 390x844 @3x in chrome and webkit with the flag forced on locally: head top 178 px on both lists, radios follow taps.
- Not verified: nothing on a real phone; the flag edit used for the capture was not committed.
