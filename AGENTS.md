# minivoip

research and proof of concept about a new way to offer voice assistance without the real plain old telephony line.

## Current state

Keep this short and up to date (status, next action, last update).

- Status: `main` has Premium notes (PR #23) and the Android app's QR code, on the landing page and in the dashboard. The real one runs in a container (phase 6); notes run through Ken's one OpenRouter key (`OPENROUTER_API_KEY`, PR #28: ElevenLabs Scribe and Claude Sonnet 5.5, about a cent a call), so they no longer need the graphics card or his Claude login; their French is for notes only, the rest of the site stays in English. `hero-motion` (the rejected 3D film) is kept unmerged until Ken says to delete it.
- Next action: Branch `full-window-screen` waits for Ken's "ship it": the shared screen that fills the window, and the new dashboard (`docs/dashboard-plan.md`: Calls tab, richer notes, Share, new Home; migrations 22 to 24 run by themselves at start, so back up `data/` first). Before shipping, with Ken's `task dev` on, run `site.mjs` and `notes-real.mjs`, both updated for the new pages and not run since. Two ideas to put to Ken: the caller's phone number in a note with a Call button; keep the "record your welcome again" warning after a reload. Before the next server deploy, the Android app must be reachable on Google Play: set `MINIVOIP_PLAY_URL` in `.env` to Play's invite link for testers. `main` now sends "Get the Android app" to Google Play, whose public page was a 404 on 2026-12-19, so the container was left on the 2026-11-21 version (which still serves the APK itself). Then: give Jean-François (a friendly beta tester, consultant) a Premium promo code. The next time Ken runs `task dev` (now on 8091 with `data-dev/`, still opened at localhost:7331), run `site.mjs` against it: it hasn't run since the container, and it also checks the dev relay on 127.0.0.1:3479. Ken's graphics card froze the server again on 2026-11-21 (BAR1 94% full right after a reboot, superwhisper holds about 3 GB): the fix is Resizable BAR in the BIOS. Also: Ken tries it on his real line and installs Android 0.5 for the checks under "Real phones" in `docs/notes-plan.md`; he still has to read the words callers are told (`lines.Notice`) and check the recording rules where he operates. Parked: the Android app's native ring screen still has the old look C; polish of the admin and sign up looks; the dashboard and app still say Premium "opens after the beta"; the computer voice reads owners' greetings as English even on French accounts; email (for "forgot password" and checking addresses); payments, so people without a code can sign up; "delete my account". Ken should back up `android/release-keystore.jks` + `android/local.properties`, and could check Firebase's public key is restricted in Google's console.
- Last update: 2026-12-19, the dashboard redesign Ken approved, built on `full-window-screen` and checked with `dash.mjs`, `app.mjs`, `call.mjs`, `meet.mjs` and the Go tests; an independent score gives 27/40 (was 20) and 15/20 (was 14). Same day and branch (not shipped; waits for Ken's "ship it" and his other remarks from the first one-hour call): in the visitor's call window a shared screen or camera fills the whole window, the buttons fade out without the mouse, a Full screen button, Escape no longer hangs up then; the owner's own shared screen no longer says "Show their video". The owner's app and the meeting room keep their layout. `meet.mjs`, `call.mjs`, `app.mjs` and the Go tests pass; `site.mjs` not run (no dev server). Same day, merged `play-store` (the Android app from Google Play only, Android 16, `/deploy`), not deployed (see Next action). On Ken's line, choice 2 "Joindre Ken" rings his phone and open apps again instead of going straight to voicemail (changed in `data/`). Earlier, 2026-11-21, phase 6: the real minivoip runs in a container (`Dockerfile`, service `minivoip` in `~/Documents/DEV/docker-compose.yml`, copy of it `docker-compose.yml.bak-before-minivoip`; host network, 127.0.0.1:8090, `data/` mounted), nightly backup by cron (`scripts/backup.sh`, `~/minivoip-backups`), `task dev` beside it on 8091 with `data-dev/` and its own relay. Checked: image pages and assets in production mode, the live site through Caddy, health, a backup. After a reboot it came back by itself, healthy; screenshots of the live landing and call pages look right. Not yet: `site.mjs` on the new `task dev` setup. Shipped as PR #29. Same day, notes through OpenRouter (`notes/openrouter.go`; a call's two voices cut apart with ffmpeg; `notes-real.mjs` passes through it, the whole day's tests cost 2.5 cents). The key also sits in Ken's `~/.zshrc`/`~/.zshenv`, so tests must clear `OPENROUTER_API_KEY`. Same day, shipped `quiet-notice-dark-button`: no computer voice about recording (writing only), and the Call button stays dark when away. 2026-11-05, PR #25: "Upload a file" beside Record on What callers hear, the tag now says "Your recording". JP's French welcome and voicemail are on Ken's line; the voicemail greeting still waits for his ear. OMT has a link in its contact section (`data-corner="off"`, uncommitted in OMT, waits for its rebuild); minicrm has the corner button. 2026-11-04, the demo without keys works: `node tests/e2e/notes-real.mjs` passes a real call and voicemail between headless browsers, with real transcripts and summaries. Not yet on a real phone, Safari, or ElevenLabs and the Claude API. Earlier that day, built Premium notes in a loop from `docs/notes-plan.md` (its Log says what was chosen at each step), migrations 14 to 21 ran on the dev database. Language per account, a background worker with ElevenLabs Scribe and Claude, voicemail notes, the Notes tab, callers told first, calls and meetings recorded in the owner's browser, Android 0.5 (built, not published), the landing page's words. An independent review's findings are fixed. Tested with fake services and two real headless browsers; no real service, real phone or Safari yet. Earlier, 2026-11-03: PR #22, security fixes; Android 0.4 published (0.3 kept as `data/android/minivoip-0.3.apk.bak`); a copy of the database from before migration 12 is `data/minivoip-before-security.db`. The relay call in `site.mjs` failed once in 8 runs on 2026-11-03, cause unknown; if it fails again, suspect the relay limits first.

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
