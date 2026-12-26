# Design

How minivoip looks. Product truth lives in PRODUCT.md; the landing wording in docs/landing-copy.md.
First built on the landing page (`pages/home.templ`) on 2026-10-21; the other screens follow it next.

## Direction

Clean, lean and modern, at the craft level of top product sites (Quo, Aircall, Linear). The product explains
itself: the landing page is look "Voice" (2026-10-25), and its hero says in one line and five icon steps how a call goes (2026-11-01). No themed metaphors (answering machines,
key tags, lanterns) and no objects drawn as decoration: Ken rejected both.

## Colors

Two sets of tokens in `assets/css/globals.css`, light and dark: the shadcn neutrals on `:root`, and `.lp` / `.dash`
(landing page and dashboard) on top: ink #0c0c0d, muted #66666c, hairline #e7e7ea, soft #f4f4f5, white. The app's are in
`app.css`, the call window's in `callscreen.css`, the same values.

Ink buttons (`primary`). Colour is reserved for meaning:
- the logo's bar colours (orange #f3840f to blue #143495) for the live call path and played voice waves only;
- orange #f46422 for the caller's chosen option;
- deep orange #c2410c for what's new or due on the dashboard: new messages, an action's date;
- peach #fff4ec and #ffe4d6 behind one thing to notice (the next setup step, a word found by search);
- green #16a34a for Answer, check marks and "your line is on"; amber #d97706 when it isn't; red for Decline, recording,
  missed calls and hang up.

Every text reaches 4.5:1 on what's behind it.

## Typography

Served from `assets/fonts/`, never from Google (`assets/css/fonts.css`).
- **Funnel Display** for headings and **Funnel Sans** for the rest, on the landing page, the dashboard, the app and the
  call window. Landing: 88px hero, 60px sections. Dashboard: 28px page title, 17px sections, 16px text, 14px details,
  never under 13px except the phone's tabs.
- **Onest** (`--font-sans`) on sign up, log in and admin: headings semibold, `tracking-[-0.03em]`.
- **JetBrains Mono** only for code and links to copy.
- Headings have tight tracking (-0.015 to -0.035em) and `text-wrap: balance`; body text stays under 70 characters a line;
  times and counts use tabular figures.

## Layout

`max-w-6xl` content and a 16px gutter on the landing page, 1060px on the dashboard. Lists use hairline rows (`border-t`),
not grids of icon cards. On a phone, columns stack and everything to tap is 44px tall.

## Shapes

Cards have a 14 to 20px radius with a 1px hairline ring (`shadow-[0_0_0_1px_var(--border)]`); a soft offset shadow only on
the hero picture and on windows. Buttons are pills on the landing page, the dashboard and the app, 10 to 12px elsewhere. One
elevation per element (ring + shadow, never border + shadow).

## Components

Copied shadcn-templ components in `components/` (button, input, badge, icon: Lucide, one stroke weight), reused before
writing one. The project's own:
- **Buttons:** one ink button a page for its main action, the others white with a hairline ring, the least important a
  text link. Words name the action ("Copy link", not "OK").
- **Focus:** a 2px ink outline, 2px out (`:focus-visible` in `globals.css`), inside the edge in menus and rows
  (`.focus-inset`).
- **Windows** (`sheet` in `pages/dashboard.templ`): a native dialog, centred on a computer, rising from the bottom on a phone.
- **Copy** (`copyButton`), **links shown whole** (`shownValue`), **the owner's badge** (`dashBadge`), the stage
  (`assets/css/stage.css`): see their sections below.

## Landing page (chosen 2026-10-25: look "Voice")

Ken rejected the warm look B and the white "Keynote" rebuild (same layout, only recoloured), then three more
directions, and asked for ten. Ten mocks each held to a top site were shown
(https://claude.ai/artifact/8AZNbvGtZWkXWjugauaBTM); he liked 2 Spectrum, 6 Voice, 8 Swiss and 10 Signal, and
chose **6 Voice**, held to ElevenLabs and Spotify, with two borrowed pieces: **Spectrum**'s logo-colour field (held to
Stripe), used once, and **Swiss**'s line of code to paste (held to Vercel). Built in `pages/home.templ`
(`assets/js/landing.js`); the words are in `docs/landing-copy.md`.

- **Type:** Funnel Display for headings (`.lp-display`) and Funnel Sans for text, loaded by the page itself (the
  rest of the site keeps Onest). Headlines semibold, tight (`tracking-[-0.04em]`): hero 88px, sections 60px.
- **Colour:** pure white, ink #0c0c0d, muted #66666c, hairlines #e7e7ea, soft grey panels #f4f4f5 (`.lp` tokens in
  `globals.css`). Buttons are ink pills. The logo's colours appear in three places only: the line under the
  hero's "in one click.", the line between the hero's steps, and the one gradient field (`.lp-spectrum`, blurred radial blobs from orange #f3840f to blue
  #143495). Peach #ffe4d6 highlights `your-business` in the code to paste. One dark moment: the closing band (`lp-ink`). Dark mode:
  #0b0b0c ground, the same band and field.
- **Hero (`hero`, `heroSteps`):** centred on a computer, like the steps and the band under it (Ken, 2026-11-01:
  a left headline over centred steps looked unaligned); left-aligned on a phone. Headline 84px on a computer, a
  line in the logo's colours under "in one click.", then sub, buttons (Get my line, and "Call us" whose orange phone rings every 6 s with a soft
  orange ring around the button) and price line, then six steps on one line (`.lp-steps`), the last "Notes written for you" (2026-12-23): 64px round icons with
  a hairline ring, their words under them, joined by a 2px grey line that fills in the logo's colours; behind the
  line, one faint grey voice wave (`--wave`, #ececef; 150px band, drawn on a canvas by `landing.js`) from Call us
  to the screen, passing behind the icons so it reads as one signal (Ken, 2026-11-01: colourful bars were too
  loud); no wave before Call us (there is no sound before the visitor taps) or after the screen and the notes; Call us is the orange
  #f46422 circle, Premium an orange outline tag with darker orange words (#c2410c, 5:1 on white). On a phone the steps stack down the wave, right under the
  headline.
- **A call on your computer and your phone (`callLoop`, 2026-12-23, picture v4 and Ken's red box):** a short 32px-radius
  band with the gradient field, its height set at 25% of its width (320px at full width), whatever the words, so the
  owner's computer and phone are clearly bigger than it and stand out about 15% above and below (Ken: the relief of the
  first version). No heading of its own (the hero already says it; a hidden heading and list keep it for screen
  readers), no progress bars and no Pause button (Ken removed them). Left: one step at a time as the band's big title
  (Funnel Display, about 52px, always two lines, the break set in `loopSteps`), a white "1 of 5" label (with a black
  "Premium" label on 2 to 5) and one short line; the five steps share one place, and the old one goes before the new
  one comes. Right: a browser window on `/app`, `/dashboard/calls`, `/dashboard/notes` and an Android phone drawn as
  phones are made today (corners about 11% of its width, a thin black bezel, a punch-hole camera, side keys), side by
  side and centred on the same line, with a layered shadow. On a phone the devices come under the words and stand out
  of the band's bottom. The band is a size container (`.lp-spectrum`): sizes in cqw on `.lp-band` follow the band, not
  the window. A fast slideshow of one call, about 13 s: both ring and the cursor and a finger go to Answer; video, with
  made-up faces; the computer shares a screen (the phone steps back, grey: phones can't share); both draw on the
  whiteboard (the lines draw themselves); hang up, "Writing your notes…"; the note (step 5, "Every call, written up
  for you", 4 s), the phone fades away, the computer moves to the middle, the camera goes to Next actions and three
  boxes tick; then straight back to the ring. It is set on shot 1 just before it is seen, plays only on screen, picks
  up where it was within 30 s; with less motion it rests on the notes, ticked. Pictures in `assets/landing/` made by
  `node scripts/landing-loop/render.mjs` from `scripts/landing-loop/screens.html` (faces: `src/marc.jpg`, `src/joe.jpg`,
  made-up people made with fal.ai); checked by `node tests/e2e/landing.mjs`.
- **Sections:** centred heads (`sectionHead`) for the call grows, plans and questions; plans as one white card
  and one grey card (prices "planned"); the maker's quote large; three steps beside the code to paste
  (`.lp-code`, `your-business` highlighted) and a picture of the orange Call us button it makes.
- **"Call us now"** calls minivoip's own line, in the hero and the closing band. Tests never press it.

## Sign up and log in (polished 2026-11-01)

`accountShell` in `pages/account.templ` (sign up, log in, and step 2 "your business"): the logo and one white card
(hairline ring + soft shadow) on the light grey ground, in the middle of the screen a little above centre on a
computer, at the top on a phone (the keyboard never covers it). Onest, the site's shadcn tokens. Fields are 40px,
as tall as the ink button. Form fields follow the site's theme, not the computer's (`color-scheme` in
`globals.css`), and a field the browser fills in (saved email, password) keeps its own white look: Ken saw Chrome
draw them dark grey-blue on a dark computer with the site set to light. Sign up ends with the language of the notes:
two choices side by side (`languageChoice`, as tall as the fields, an ink outline on the one chosen), Français first
and already chosen. The same choice is on "Language of your notes", from the account menu.

## Dashboard (redesigned 2026-12-19: "menu on the side", calmer)

For owners with no tech skills: is my line on, what waits for me, what was said. Ken approved it as pictures beside
the old screens (https://claude.ai/artifact/AJKDaKSgbQMdnrQ8LetSuG). It keeps the side menu and the site's own type:
`.dash` shares `.lp`'s tokens in `globals.css` (ink, Funnel Sans, headings in Funnel Display); its screens are in
`assets/css/dash.css` (`dh-`). The page is white (dark #0b0b0c); grey (`--side`, #f6f6f7, dark #141416) is for the menu
and the few boxes. Rows divided by hairlines, not cards. Orange (`--due`) only means new or due.

- **Frame** (`dashShell`): a grey menu on the left (248px): the logo, **four tabs** (Home, Calls with the orange count
  of new messages, What callers hear, Business), the open one a white row with a hairline; at its foot "Get the phone
  app" (the window with the app's QR code; a Download button on a phone) and the account (letter, business, email).
  Its menu (a native popover) holds Change password, Language of your notes, the phone app, Log out, and "minivoip
  admin" for staff only: minivoip's own admin is never a tab. On a phone a top bar and the four tabs fixed at the
  bottom. A "Questions?" line closes each page. Pages are 1060px wide at most; the two pages of fields
  (What callers hear, Business) keep their cards, 768px wide, so a line of words stays short. A field's edge is darker
  than a hairline (`--input`, 3 to 1).
- **One black button a page**, for what most people came to do; the rest are white pills with a hairline. Buttons are
  40px, 44px on a phone (`.dh-btn`, `pill`, `.hr-pill`). Everything to tap on a phone is 44px.
- **Home** (`Dashboard`): the business and the line's status (green: calls ring you; amber: away, or no phone yet);
  a grey strip with the call link, Copy link and Try it; **For you today** (new messages, notes with things to do, the
  one due first on top, then the next setup step; `HomeTab.today`); the latest four calls. Beside them, Share your line
  (website, emails, video meetings, each opening a window) and What callers hear.
- **Calls** (`pages/calls.templ`, `calls.js`): every call, message and meeting in one list by day, with search (names,
  words said, dates; accents don't matter) and four chips: All, Messages, To do, Missed. A row is its title, one line of
  what it was about, when and how long, and what's left to do. The whole row opens the note; a message plays right in
  its row. "Notes on · 1.5 of 10 h" opens the switch, the hours and the language; on Basic, what Premium adds.
- **Windows** (`sheet`, a native dialog): centred on a computer, rising from the bottom on a phone; Esc, Close or a
  click outside close them. The website code lives only there, with where to paste it on Wix, Squarespace, WordPress
  and Shopify.
- **Deleting** asks nothing and offers Undo (`undoToast`, 12 seconds on screen, 10 minutes on the server).
- **Links and code to copy show whole** (`shownValue`), the code to paste highlights the line name on peach
  (`--now`). **Copy** (`copyButton`) shows a check and "Copied"; screen readers hear it (`copyStatus`).
- **Keyboard focus, every page:** a 2px outline in the ink colour, 2px out (`:focus-visible` in `globals.css`), inside
  the menus (`.focus-inset`).

## A note (2026-12-19)

`pages/notes.templ`, `note.js`, `/dashboard/notes/{id}`. After an hour-long call the owner wants what was decided and
what to do, not 993 lines. The title says who and what ("Nouveau site web avec Marc, Studio Boréal"), never "Call".

- **Summary tab:** two sentences in 18px, What was decided (a label and a line each), What you talked about (each topic
  jumps to where it was said). Beside it (on a phone right under the summary), in the page's one grey box, **Next actions** to tick, the dated ones first,
  six and then "Show n more". A tick saves itself; one that couldn't be saved goes back and says so.
- **Transcript tab:** a search that stays in sight, with next and previous, then the topics as parts that open, what one person said in a row kept together, real
  names when the caller said theirs. An hour-long call is 2 phone screens of summary and 11 of transcript with its first part open, against 96 on one page before.
- **Share** (the black button): first what to include (the transcript only if ticked), then by email, a private link
  (30 days, can be turned off), a PDF, or the text to paste. Never a Markdown file.
- **The clean page** (`NotePaper`, `layouts.Paper`, `.np`): what a PDF or a private link shows: the business's logo and
  name, then the note, always light, whole in the note's language. Figures never break ("1 200 $", `together`).
- The dashboard's own words stay in English; the note's words carry `lang`. A page with a note being written looks again
  every 15 seconds. Older notes keep their summary, with "Write it again".

## What callers hear (2026-11-02)

The owner's one place for everything callers hear; it replaces the "Voice menu" editor. Ken couldn't find where to
change his menu or record his voicemail after the redesign, and picked this from the picture
https://claude.ai/artifact/EisCY92EKymwYNacqeAjCB. `hearForm` in `pages/hear.templ`, `assets/css/hear.css` (plain CSS:
the same form on the dashboard and in the app, in their colours), `assets/js/menu.js`.

- **Three numbered cards, in the order a caller hears them:** 1 Welcome, 2 Choices, 3 Voicemail greeting (when a call
  is missed, while away, and on a "Take a voicemail" choice). The top has "Hear it like a caller".
- **Recording cards** (`voiceCard`): the record button is always in the card's top right corner (an ink pill "Record
  my voice", or a white "Record again"), with a white "Upload a file" beside it (MP3 or M4A, also OGG and WebM; 1 minute
  and 3 MB at most, checked in the browser), and a tag says "Your recording" or "Computer voice". With a recording: a player with
  the voice drawn as bars and "Use a computer voice instead". Without: the words to read out.
- **What to say when you record** (peach, on the welcome): the page writes out the greeting and the choices, since a
  recording replaces the spoken list. A red line asks to record again when the choices have changed since.
- **Choices:** short rows (key, name, what it does, Change); a row opens to edit it (`<details>`). A voicemail choice
  has no message of its own: it plays the voicemail greeting.
- **Saving:** a dark bar "You changed something · Save" follows the screen once something changed, above the tabs on a
  phone; "Saved." shows for 4 s. The page never reloads: in the app that would drop the call socket. Leaving with
  unsaved changes asks first.

## Call window (chosen 2026-10-25: look A "the voice in the middle")

What a visitor sees after "Call us": `/call/<line>` (`pages/call.templ`, `assets/css/callscreen.css`,
`assets/js/call.js`). A critique on 2026-10-25 (`.impeccable/critique/`, 21/40) found the old dark phone screen
generic and buggy; Ken picked A from three propositions (https://claude.ai/artifact/UefEpYx2avVwMxAyRekqLS: A the
voice in the middle, B answers first, C like a text conversation).

- **Look:** the landing page's world: white, Funnel Display and Funnel Sans, ink #0c0c0d, muted #66666c, soft grey
  #f4f4f5, ink buttons, red #d33a2c only for hang up and recording. The choice the voice is naming is on peach
  #ffe4d6; what the voice says is written in plain grey, nothing lights up word by word. Always light. The page has
  its own bare layout (`layouts.Plain`): no site CSS, htmx or component scripts.
- **The business's face:** its logo (`line.logo`) filling its shape edge to edge (Ken, 2026-10-29: no white plate or ring), else its initials on an
  ink square (`initials`); the same in the meeting room and as the owner's face on the stage (`faceBadge`). Asked
  when the line is made, changed on the dashboard (Ken, 2026-10-27). The owner frames it in a round guide, since
  round places (the stage, the website button) cut the square's corners; transparent parts show white. No business colour or background yet (parked).
- **Phone:** the whole screen. **Computer:** one 400px white panel on the grey ground, the size of the call window it
  becomes on a business's website.
- **Steps, one view each:** Start (name, big ink "Call us" button, a line that the browser will ask for the
  microphone) → the menu, like a phone's call screen (Ken, 2026-12-25: "people should understand this is a phone"):
  the business's face, its name and the call's time from the first second, "Choose an option" over the choices as
  big buttons that light up when the voice names them, a round red Hang up. What the voice says is written once
  under the name, plain grey, like a caption (for a phone on silent, a muted laptop, someone hard of hearing);
  nothing moves in it and no word lights up (Ken found the word-by-word highlight glitchy), and no voice wave. A
  "play" answer's words replace the welcome and the menu stays; a "link" choice
  opens its page at once from the press and the call goes on (an "Open the page" button only if the browser blocked
  it) → Ringing (rings around the owner's initial, "You chose: …", the countdown to voicemail, "Leave a message now",
  red Hang up; a line already on a call skips this and goes to Leave a message, saying "Marie is on another call." first) → On the line (timer, a wave that moves with the owner's voice, Mute and Hang up: Mute exists only
  here) → Leave a message (the same call screen, the greeting written out the same way; after the tone "Recording 0:12 of
  2:00" and a round red Hang up, which sends the message, like a phone; no Send or Start over) → the end (a check for
  "Message sent", "Try sending again" when the upload fails, "Back to the website" when a page sent the visitor here,
  "Call again"). On a website there is no end screen (Ken, 2026-12-25: "extra step for nothing"): the card shrinks
  into the bar with "Call ended" or "✓ Message sent to Marie" for 2 seconds and goes; only a message that didn't go
  up keeps a card, with "Try sending again" as its one button (× gives up).
- **Microphone blocked:** a red-tinted note under the choices says how to allow it, with Try again.
- **Video, screen and whiteboard (2026-10-25):** on the line, five round buttons: Mute, Camera, Screen (computers
  only), Whiteboard, Hang up. While a camera, a screen or the whiteboard is on, the stage (below) takes the place of
  the voice wave, the owner's name and the timer move to a small header, and the call takes the whole window, on a
  computer too.
- **The picture has the whole window (2026-12-19, after the first one-hour call: "a screen inside a screen, too small"):**
  a shared screen or a camera goes edge to edge on black (`data-fill`); the name, the buttons and the small pictures
  float over it in dark glass and fade out after 3 seconds without the mouse (`.is-idle`); moving it, a tap or a key
  brings them back, and that tap never presses a button. Only the recording's red dot never goes. The whiteboard keeps
  its room and its buttons. A sixth button, Full screen, hides the browser's own bars too (not on an iPhone, which can't).
- **Notes on (2026-11-04):** a quiet line with the recording's red dot (`noticeLine`, `.cw-notice`) on every step from
  the start to the call and the message, in the account's language; the words are in `lines.Notice`. Never said out loud (Ken's choice, 2026-11-05).
  Before the tone the shorter message version is said. A menu that only plays messages records nothing and says nothing.
- **Keys:** the number keys pick a choice (not with Ctrl, Alt or Cmd); Escape hangs up, except while a picture or the whiteboard is on
  (it leaves full screen then, never the call).

## Call button on a business's website (chosen 2026-10-27)

`w.js` (`assets/js/w.js`), pasted by the business into its own site; Ken picked it from the mock
https://claude.ai/artifact/GUgtWk5t9fAzWQMFrn9aUK. A pill in the bottom-right corner, in a shadow root so the site's
styles and ours never mix; system fonts (the site's page doesn't load ours).

- **Here** (Available switch on, a choice that rings, and a phone that can ring: an open app or one with push): ink
  pill, the business's logo filling a circle (else initials on white) with a green dot that pulses, a phone icon, "Talk to us
  now". A small white note above: "<Owner> is here. Talk to us now."
- **Away:** the same ink pill and logo (Ken's choice, 2026-11-05), with a grey dot that doesn't pulse, a message icon, "Leave us a message" (a faint light ring keeps the pill visible on dark sites);
  the note says "We're away. Our menu answers, or leave a message." The menu still plays (hours, links, answers):
  a ringing choice says "Away now: leave a message" and goes to voicemail.
- The note has an ×, remembered for the visit; it's hidden on phones. The status is read again every minute.
- **`data-corner="off"` on the script:** no corner button, for a site with its own `data-minivoip-call` link (OMT, in its contact section).
- **A click opens the call card, on any site (Ken, 2026-12-25, "the mix" of option 1's voice menu and option 3's
  call bar: https://claude.ai/artifact/7xiknbANZWJPqAYr93CXJL):** one click and the menu plays, no second click. The
  website's page is dimmed (ink at 42%) and blurred (8px) and doesn't scroll; a dark card (440px, the call page in a
  frame, `?card`) rises at the bottom centre, as tall as what it shows. While ringing and talking it shrinks into a
  slim dark bar in the same place (420px) and the website is usable again; while a camera, a screen or the whiteboard
  is on it takes the whole page. On a phone the card and the bar span the width, 12px from the edges. Esc or a click
  on the blurred page close it, but never while a call is on. The corner button hides while it's open.
  Before this, on another site, the call opened in its own browser window (security review, 2026-11-02); that is
  now only the fallback for a site on plain http or whose Permissions-Policy forbids the microphone (and on a phone, the call page then
  takes the whole screen). See "Call on a website" for the card itself.
- The site's own links can open the same window: any element with `data-minivoip-call`. While one of them is on
  screen, the corner button fades aside, so two call buttons never sit on top of each other (on a phone it covered
  the hero's). The minivoip landing page uses it: our own button in the corner, and its "Call us now" buttons open
  the window (Ken's line).
- **The call page** says it too: under the name a green "<Owner> is here" or a grey "Away right now", and the big
  button reads "Hear our menu" (white, ink ring) when away.

## Call on a website (the card look, 2026-12-25)

The call page inside the Call button's card (`/call/<line>?card` in w.js's frame; `html[data-look="card"]` in
`assets/css/callscreen.css`, call.js). Same steps and words as the call window, in option 3's dark look, one thing on
the screen that changes shape:

- **Dark:** ground #0c0c0d, white text, choices on #1d1d20, the choice being named (and the chosen one) white with ink
  text, white primary buttons, the business's initials on white, Hang up red.
- **The card:** the call screen's face, name and clock at the top; the menu starts by itself (the website's click counts; a browser that still won't play sound, like an
  iPhone, shows the start screen and its Call us button). × in the top right closes it before a call; during a call
  that corner holds "make small" instead.
- **The bar** (ringing and talking, `callBar` in `pages/call.templ`): the owner's face (a green ring pulses while
  ringing), "Ringing Marie…" and the choice, or "Marie" and the time, the recording's red dot when notes are on,
  voice bars on the line, then round buttons: the arrow (opens the whole call as a card, with "Leave a message now",
  camera and screen), Mute (on the line only) and Hang up in red.
- **The whole page:** a camera, a screen or the whiteboard, exactly as on the call window.

## Owner app (redesigned 2026-11-01: the dashboard's look)

One installable web app for the owner, on the phone and the computer (Chrome "Install", or "Add to Home Screen" on
iPhone): `pages/app.templ`, `assets/css/app.css`, `assets/js/phone.js`; the app's log in screen uses it too. Ken
first picked look C (warm beige, Onest, 2026-10-24), then disliked it; on 2026-11-01 he picked proposition 1 of three
(https://claude.ai/artifact/QUHgeBgYVQ15wUVRSnvCCw: 1 like Stripe, the dashboard's look; 2 Spotify-like dark; 3 a
calm white page), "exactly like proposed", so the app and the dashboard read as one product.

- **Look:** the dashboard's: light grey ground #f6f6f7, white cards (16px radius, a 1px ring #e7e7ea), ink #0c0c0d,
  muted #66666c, Funnel Display for titles and Funnel Sans for text, pill buttons. Peach #ffe4d6 for a new message
  and the caller's choice; burnt orange #b8430f with white for the count of new messages (5:1, 12px); green for
  Available and Answer, amber for a pause or a phone that won't ring, red for missed calls, Decline and Hang up.
  Always light. Everything you tap is 44px or more.
- **Plain words on every call:** "New message · 0:42" (then "Message" once played), "You talked · 4:18", "You
  declined", "Missed while you were away", "Missed call"; the second line "Chose “Book a room” · 9:36 PM". The
  dashboard's Latest calls uses the same words (`entryTitle`).
- **Tabs** (Ken approved the critique's pictures, 2026-12-25, https://claude.ai/artifact/MixBtDzjwECdr6Giqbo38T):
  Calls (the count of new messages), Greeting ("What callers hear" on a computer), Room (Premium only; Basic has
  no Room tab), Account (the business's logo in small). The business's logo, or its initials, also sits top right
  on the Calls screen and opens the account; on a computer the account stays at the foot of the menu. No Messages
  tab: chips above the calls show All, Messages (with the count) or Missed. `#messages` and `#voicemail` open the
  calls showing the messages.
- **Account:** the logo big (104px) with a pencil: tap it to pick a picture, frame it in the same crop window as the
  dashboard's (`logoCrop`, `logo.js`), and it changes everywhere in the app at once. "Your business": business
  name, your name (callers see it: "Joe is on another call"), the notes' language on Premium; Save stays on the
  page. "This phone": ringing with the app closed, Turn on ringing, Test it. Install only in a browser, or in the
  Android app when an update is ready. At the foot the email, the Android app's version, and Log out.
- **Does my phone ring?** A band on top of Calls (`Availability`), and it tells the truth: green "This phone rings.
  Even when it's locked." ("You're available. Calls ring on this computer and on your phone." on a computer); amber
  "Rings only while the app is open" with "Turn on ringing" when this device has no notifications; amber "Paused
  until 3:04 PM. Callers can leave a message."; white "You're off. Every call goes to a message."; grey "Offline.
  Reconnecting…" when the connection drops (no floating pill). On a computer three buttons in the band
  (Available with a check, Pause 1 hour, Off; the current one filled); on a phone "Change" and a menu. While
  away, calls go straight to voicemail.
- **Lists:** one white card, the days (Today, Yesterday) inside it; round icons (peach for a new message, green for
  talked, red for missed); an ink play button on messages, a chevron on calls. Every row opens: on a phone in a
  sheet from the bottom (Back or ✕ closes it), with a message's big player and Delete. Delete goes at once, with
  "Message deleted · Undo" for six seconds; nothing deletes from the list itself.
- **Computer** (900 px and wider): a white menu on the left (248px), then the title and band across the page, the
  list (420px) and on the right the open message or a "Calls ring here" note. The message: when, "New message ·
  0:42", "The caller chose [Book a room]" on peach, a big player with the message's real voice drawn as bars that
  light up in the logo's colours as it plays (click to jump), Delete, and "Callers are asked to say their name and
  phone number in the message." What callers hear (the same form as the dashboard's), Room and the account take the page (680px max).
- **Call coming in** (the whole phone screen, the whole window on a computer): white; "Incoming call from your
  website", the business's face (logo or initials) with two faint rings that pulse, "Someone wants to talk to
  you", "They chose [Book a room]", a bar draining to voicemail with "Goes to voicemail in 0:29", a big green
  Answer pill, a white Decline pill, "If you decline, they can leave a message." On the line: "Talking with a
  website caller", Mute, Camera, Screen, Whiteboard and a red Hang up. If the window is behind others, the app
  also shows an "Incoming call: <business>" alert that brings it to the front, and flashes the tab title (Ken,
  2026-10-24: a corner card was too easy to miss).
- **Notifications** (computer and phone): the title names the business ("Incoming call: Joe's B&B", "Missed call:
  …", "New voicemail: …"), the text is plain ("Someone on your website wants to talk to you."; not the menu
  choice, whose label reads oddly to the owner), and the picture is the business's logo cut into a circle on white
  (the minivoip mark without one), so it stays round where the desktop draws pictures square (Omarchy's mako).
  The browser adds the site's address under the title; a page can't remove it.
- The Android app's own ring screen (`RingActivity`, native) still has look C's layout, in the app's colours since
  0.6. The Android app keeps the page between the status and navigation bars (Android 15 and later draw under
  them) and opens the phone's own picker for file fields (the logo, a greeting's sound file).

## The stage: cameras, screens, whiteboard (2026-10-25)

One look for the call window, the owner's app and the meeting room (`assets/css/stage.css`, `assets/js/meet.js`):
dark tiles (#18181b, 18px radius) on whatever page holds them; a person without a camera is their initials on a
grey circle; names in a small dark pill at the bottom left, with a red crossed mic when muted. Two people: the other
fills the stage, me in a small corner tile (only with my camera on, mirrored). Three or more: a grid. A screen or the
whiteboard fills the stage (the newest one), with the others small and, under it, only the people whose camera is on
(Ken, 2026-10-27: empty tiles were noise); a click on a
small screen or the whiteboard makes it fill the stage. My own screen shows small as "Your screen" with a red
"Stop sharing" on it, never big unless I click it (a full-size copy of my screen repeats itself); Ken asked for this
after his first test, 2026-10-26. It never waits for "Show their video", which is for the caller's pictures. The whiteboard is white paper with a faint dot grid (16:10, it
fits the space like a slide) on a light grey board, five pens (ink, orange, blue, green, red), Undo, Clear and a
close button. Opening or closing it does so for everyone. The whiteboard stays open on my side while I show my screen.

## Meeting room (2026-10-25)

Notes on (2026-11-04): a quiet line with the recording's red dot at the door, while waiting and in the room
(`roomNotice`), never said out loud. The host also reads "Recording for your notes", or why not.

`/room/<line>` (`pages/room.templ`, `assets/css/room.css`, `assets/js/room.js`). The call window's world (look A:
white, Funnel, ink, red only for Leave), not a new look.

- **Get ready:** the camera preview (dark, 16:10 on a computer, 4:3 on a phone) with Mic and Camera buttons on it,
  beside the business's initials, "Meeting room", its name, "Your name" and a big ink Join (the owner: "Open the
  room", no name). On a computer, one white card on the grey ground; on a phone, stacked.
- **Waiting:** an orange pulsing dot and "Waiting for <owner> to let you in…", with Leave. Declined, removed or no answer:
  "<owner> didn't let you in.", "<owner> removed you from the room." or "<owner> didn't answer.", with Join again.
- **In the room:** a bar (initials, name, "Meeting room · 3 people", Copy link), "Nobody else is here yet" with the
  link while alone, the stage, then Mute, Camera, Screen, Whiteboard and a red Leave. The host also gets the door, a
  soft grey band above the stage: "Ana is waiting" with Decline and an ink Let in; a People chip in the bar opens the
  list of who is in the room, each with Remove.
- **The owner's app:** a Room tab (the link, Copy, "Open the room", three steps) and, when a guest waits, a dark pill
  on top of every tab, "Ana is waiting in your meeting room · Join".
- **A caller's picture (2026-11-03):** in the owner's app, a caller's camera or screen shows only after a tap: the face stays, with a white "Show their video" pill under it. One tap shows everything for that call.
- **Basic accounts** (2026-10-25): no room and no Camera, Screen or Whiteboard in calls, on either side (the visitor
  never sees an upsell). The owner's Room tab and the dashboard's Meeting room panel show a small ink "Premium" tag
  and one line on what it adds, "You're on Basic. Premium opens after the beta."

## Motion

The landing page has one authored moment, the hero, about 8 s once per page view: the headline's words come in
one after the other out of a blur, its line in the logo's colours wipes in under "in one click.", then each step
comes in (its icon grows out of a blur and sends out one ring in its colour on the line) as the line fills up to
it; when Call us is pressed the faint voice wave starts there and runs on with the line (its front edge rises
like a voice arriving); Call us is pressed
with one ripple, the phone icon shakes, "Hi, it's Marie!" comes in, a stroke draws on the screen icon, then
Premium. The headline and steps are CSS (`globals.css`); the wave is `landing.js`, which takes its time from the
steps' own animation so they meet, keeps moving gently while on screen and stops when off screen or hidden.
The hero's Call us button rings every 6 s (its phone shakes, a soft ring grows around it). Smooth ease-outs only, no bounce. With `prefers-reduced-motion` everything simply shows, on a still wave in
colour. Smooth scrolling to the sections, off under `prefers-reduced-motion`.
