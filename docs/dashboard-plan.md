# Dashboard redesign: the loop plan

Ken said yes on 2026-12-19 to the whole proposal (https://claude.ai/artifact/AJKDaKSgbQMdnrQ8LetSuG: today's screens
beside the new ones). After his first one-hour call, the notes were the weak part: 993 transcript lines on one page,
every call named "Appel", nothing to share. Branch `full-window-screen`. Never push; shipping waits for "ship it".

## Rules of the loop

- Do the steps in order. A step is done when its tests pass; then tick it and add a line to the Log.
- The site stays in English. What the notes write (and what a customer receives: the PDF, the private link) is in the
  account's language.
- No new dependency. No server started: pages are rendered by Go tests and checked headless (`tests/e2e/dash.mjs`).
- Nothing about a call leaves the account unless the owner shares it, and the transcript only if they tick it.

## Steps

- [x] 0. `/impeccable doctor`: fix what it reports.
- [ ] 1. Richer notes: title, two-sentence summary, decisions, topics with times, the caller's name if said, next
      actions with their date; old notes keep working and can be written again. Migration 22.
- [ ] 2. The note page: Summary and Transcript tabs, search, actions to tick, delete with Undo.
- [ ] 3. Share: email, private link (30 days, can be turned off), PDF, copy the text; what to include is chosen first.
- [ ] 4. Calls: one list for calls, messages, meetings and their notes, with search and filters. It replaces Messages
      and Notes; their old addresses lead to it. The notes switch, hours and language open from one button.
- [ ] 5. Home and the frame: four tabs, white page, "For you today", one black button a page, one button size.
- [ ] 6. Tests, docs, a review by fresh eyes, then score it again with `/impeccable audit`.

## Log

- 2026-12-19, step 0: DESIGN.md got its colours, typography, layout, shapes and components sections from the real CSS
  (it still described Onest, long replaced by Funnel); `android/PRODUCT.md` says the Android part is native;
  `buildPath` is "code". Left as they are: the platform stays `web` (the Android app is a web view), and DESIGN.md
  stays whole although the doctor finds it long.
