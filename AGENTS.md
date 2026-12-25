# minivoip

research and proof of concept about a new way to offer voice assistance without the real plain old telephony line.

## Current state

Keep this short and up to date (status, next action, last update).

- Status: branch `call-card` (not pushed), on top of `tester-invite` (not shipped either): the Call button on a website opens a dark call card over the page (page blurred, the menu starts by itself, no second click) that shrinks to a dark bar while ringing and talking (DESIGN.md "Call on a website"). Other websites may now frame `/call/` (`web/secure.go`), so the microphone answer belongs to the website (docs/architecture.md "Security rules"). Checked: `call.mjs` (a fake site, every shape, phone and computer), `meet.mjs`, `app.mjs`, `landing.mjs`, the Go tests, and `site.mjs` (336 checks, a real call from the card).
- Next action: Ken tries the card on OMT and his phone, then says "ship it" (both branches: `tester-invite` first), then deploy the container. Not yet tried on a real iPhone or Safari (there the card may wait on its Call us button). Still open: each Android tester's Gmail on Google Play's Internal testing list; Jean-François's Premium promo code; Resizable BAR in the BIOS for the graphics card freeze; Ken reads `lines.Notice`. Parked: the native ring screen's old look C; the admin and sign up looks; "opens after the beta"; English computer voice on French accounts; email; payments; "delete my account". Ken should back up `android/release-keystore.jks` + `android/local.properties`.
- Last update: 2026-12-25 (evening), `call-card`: Ken found the website call confusing (a big blank window, then "Call us", then a menu); brainstorm page https://claude.ai/artifact/7xiknbANZWJPqAYr93CXJL, he chose "the mix" (option 1's voice menu in option 3's dark bar look). Then, after his first try: the call screen looks like a phone (face, name, the call's time, round red Hang up), no wave or words lighting up, a link choice opens its page at once, and on voicemail Hang up sends the message (no Send or Start over); the card closes itself 4 s after the end. `notes-real.mjs` (real services) not rerun. Earlier that day, tester onboarding on `tester-invite` (above); the live `/download/minivoip.apk` already redirects to Play's internal test invite, so Android only needs each tester's Gmail on the list; the dashboard's phone window no longer says "allow the install". Before that, 2026-12-23 (evening), the band rebuilt from picture v4 and Ken's red box: no heading, step title big, devices on one line and bigger than the band (its height was following the window, not the band: fixed with a container on `.lp-spectrum`), bars and Pause removed, two impeccable reviews' fixes (title swap, no snap, phone fades, ticks when still). Before that, same day: built the approved storyboard (artifact "landing band storyboard") on `landing-call-loop`, then an impeccable critique (two independent reviews: 18/32): fixed the pause button, contrast, the hold on the notes, the stacked layout below 1280, the Android frame, the zoom and the screen-reader steps; the bigger story changes wait for Ken. Before that: 2026-12-19, shipped and deployed `full-window-screen` (backup from before in `~/minivoip-backups/before-dashboard`, old image kept as `dev-minivoip:before-dashboard`). `site.mjs` now runs on the container-era `task dev` (its relay needed a made-up public address, Taskfile): 322 checks pass, only the two Google Play 404s fail; `notes-real.mjs` passes. The dashboard redesign Ken approved, built on `full-window-screen` and checked with `dash.mjs`, `app.mjs`, `call.mjs`, `meet.mjs` and the Go tests; an independent score gives 27/40 (was 20) and 15/20 (was 14). Same day and branch (Ken may have other remarks from the first one-hour call): in the visitor's call window a shared screen or camera fills the whole window, the buttons fade out without the mouse, a Full screen button, Escape no longer hangs up then; the owner's own shared screen no longer says "Show their video". The owner's app and the meeting room keep their layout. `meet.mjs`, `call.mjs`, `app.mjs` and the Go tests pass. Same day, merged `play-store` (the Android app from Google Play only, Android 16, `/deploy`), deployed the same day. On Ken's line, choice 2 "Joindre Ken" rings his phone and open apps again instead of going straight to voicemail (changed in `data/`). Earlier, 2026-11-21, phase 6: the real minivoip runs in a container (`Dockerfile`, service `minivoip` in `~/Documents/DEV/docker-compose.yml`, copy of it `docker-compose.yml.bak-before-minivoip`; host network, 127.0.0.1:8090, `data/` mounted), nightly backup by cron (`scripts/backup.sh`, `~/minivoip-backups`), `task dev` beside it on 8091 with `data-dev/` and its own relay. Checked: image pages and assets in production mode, the live site through Caddy, health, a backup. After a reboot it came back by itself, healthy; screenshots of the live landing and call pages look right. Not yet: `site.mjs` on the new `task dev` setup. Shipped as PR #29. Same day, notes through OpenRouter (`notes/openrouter.go`; a call's two voices cut apart with ffmpeg; `notes-real.mjs` passes through it, the whole day's tests cost 2.5 cents). The key also sits in Ken's `~/.zshrc`/`~/.zshenv`, so tests must clear `OPENROUTER_API_KEY`. Same day, shipped `quiet-notice-dark-button`: no computer voice about recording (writing only), and the Call button stays dark when away. 2026-11-05, PR #25: "Upload a file" beside Record on What callers hear, the tag now says "Your recording". JP's French welcome and voicemail are on Ken's line; the voicemail greeting still waits for his ear. OMT has a link in its contact section (`data-corner="off"`, uncommitted in OMT, waits for its rebuild); minicrm has the corner button. 2026-11-04, the demo without keys works: `node tests/e2e/notes-real.mjs` passes a real call and voicemail between headless browsers, with real transcripts and summaries. Not yet on a real phone, Safari, or ElevenLabs and the Claude API. Earlier that day, built Premium notes in a loop from `docs/notes-plan.md` (its Log says what was chosen at each step), migrations 14 to 21 ran on the dev database. Language per account, a background worker with ElevenLabs Scribe and Claude, voicemail notes, the Notes tab, callers told first, calls and meetings recorded in the owner's browser, Android 0.5 (built, not published), the landing page's words. An independent review's findings are fixed. Tested with fake services and two real headless browsers; no real service, real phone or Safari yet. Earlier, 2026-11-03: PR #22, security fixes; Android 0.4 published (0.3 kept as `data/android/minivoip-0.3.apk.bak`); a copy of the database from before migration 12 is `data/minivoip-before-security.db`. The relay call in `site.mjs` failed once in 8 runs on 2026-11-03, cause unknown; if it fails again, suspect the relay limits first.

## Rules

### Workflow

#### Never start, stop or restart the Go server

- Ken runs the dev server (`task dev`) himself, in his own terminal. Never start it, stop it, restart it or run it in the background, not even "just to check".
- To check a change, ask Ken to look at http://localhost:7331, or run `go test ./...` / `go vet ./...`, which compile without starting a server.
- If something needs a restart, say so and let Ken do it.
- Never run `templ generate` (or `task build`) while Ken's `task dev` is running: it overwrites the watcher's dev-mode files and the page shows "templ: failed to render template" until the next real change to each `.templ` file makes the watcher regenerate it (no restart needed). Check code with `go test ./...` and `go vet ./...` instead.

#### Update docs in the same change

- When you change code, config, a query, a schema or behaviour, update the documentation that describes it (README, data dictionary, design doc, AGENTS.md) in the same change — never "later".
- When you add a column or field, update the data dictionary and its version-history table.
- If a doc you rely on turns out to be wrong, fix it as part of the work and mention it.
- Documentation-only edits are verified by re-reading the file.

#### Keep Current state up to date

At the end of every work session (or when the user wraps up), update the `## Current state` section of this project's AGENTS.md:
- **Status** — one or two lines on where things stand (healthy, blocked, in progress).
- **Next action** — the single next concrete step.
- **Last update** — today's date plus what changed (last PR, last major operation, open issues).
Keep it short and factual; replace stale lines rather than appending a log. Read this section first at the start of each session and never assume a blocker listed there has been resolved without checking.

### Style

#### Reuse before writing new code

- Before writing a utility, component or script, search the repo (and any shared component library named in AGENTS.md) for one that already does the job, and use it.
- Never hand-roll a parallel version of something that exists. If nothing fits, say so explicitly before writing new code and keep it minimal.
- Touch only files in scope for the task; leave deprecated or off-limits areas listed in AGENTS.md alone.
- Don't add new dependencies, build steps or frameworks without asking.
<!-- adna-kit:end -->
