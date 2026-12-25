# Landing page copy

Last update: 2026-12-23 · Source of truth for the words on `/` (`pages/home.templ`). Context: [../.agents/product-marketing.md](../.agents/product-marketing.md).
Look: "Voice" (with the Spectrum colour band and the Swiss code example), picked by Ken on 2026-10-25 from ten mocks (DESIGN.md "Landing page"). Changes to the words are noted below.

## The message (Ken, 2026-10-31)
Lead with a real person, one click away: with AI answering everywhere, that's the surprise. The voice menu is the filter, not the headline. The story: **it filters** (the voice menu), **you answer** (phone, or computer with a headset), **you show them** (screen, whiteboard: the wow). AI only takes notes, on Premium; it never talks in the owner's place. Basic is never sold as free; a promo code makes it free. The page also tests the market with Ken's friends and social network.

## Elevator sentence
minivoip puts a Call button on your website. Your voice menu answers the easy questions. When a customer needs you, your phone and your computer ring, and you can share your screen or draw together in seconds. No phone line, nothing to install.

FR : minivoip ajoute un bouton « Appelez-nous » à votre site. Votre menu vocal répond aux questions simples. Quand un client a besoin de vous, votre téléphone et votre ordinateur sonnent, et vous pouvez partager votre écran ou dessiner ensemble en quelques secondes. Pas de ligne téléphonique, rien à installer.

## Meta
- Title: minivoip: one click, and they're talking to you
- Description: the elevator sentence.

## Hero
Ken, 2026-11-01: say plainly what it is for the owner, so anyone gets it. No app screens (the app will be redesigned) and no wordplay. It replaced the voice player and the 3D film tried on branch `hero-motion`.
- Headline: Let people call you from your website, in one click.
- Sub: They tap Call us on your site, your phone rings, and you talk. No phone number needed, and yours stays private.
- CTA: Get my line · Call us (minivoip's own line, its phone rings once in a while, `MINIVOIP_CALL_LINE`; without it: See how it works)
- Microcopy: $2 a month · No phone line · Nothing to install
- Six steps under it, each an icon on one line, lighting up one after the other when the page opens:
  1. A visitor is on your website
  2. They tap Call us
  3. Your phone rings
  4. You talk, live · “Hi, it's Marie!”
  5. Show them your screen · Premium
  6. Notes written for you · Premium (added 2026-12-23, so the notes are seen before anyone scrolls)
  On a phone the steps come right under the headline, then the sub and the buttons.

## A call on your computer and your phone (the colour band, `callLoop`)
Ken, 2026-12-23: the page didn't show what amazed his first beta tester in a one-hour call (video, screens, whiteboard, and notes with next actions at the end), nor that the phone app and the computer are the same thing. Storyboard approved the same day: https://claude.ai/artifact/6fgv75AKKVWYTXHW5gC46q
- No heading of its own (Ken, 2026-12-23: the hero already says it). Each step is the band's big title in turn, with a small "1 of 5" label (and "Premium" on 2 to 5) and one short line, changing with the screens (picture v4: https://claude.ai/artifact/Vzb7hAt9MpBhktgfAqNip5):
  (Each title is set on two lines: "Your computer / and phone ring.", "You see / each other.", "You show / your screen.", "You draw / together.", "Every call, written / up for you.")
  1. Your computer and phone ring. · Answer on whichever is closer. Same app on both.
  2. You see each other. · Premium · Turn your camera on with one tap.
  3. You show your screen. · Premium · Walk them through it from your computer.
  4. You draw together. · Premium · One whiteboard, both of you drawing live.
  5. Every call, written up for you. · Premium · For every call, you get the transcript, a summary and the to-do list from that call. (Ken: say what you get, not "the call is recorded".)
- Picture: a fast slideshow of one call, about 2 s a step and 4 s on the notes (no bars, no Pause: Ken, 2026-12-23). The computer's browser window and the phone app, side by side on the same line, clearly bigger than the band (it is about 70% of the computer's height) so they stand out above and below it: both ring ("They chose Talk to Joe") → video with Marc (real-looking made-up faces) → your screen, on the computer (the phone dims: phones can't share their screen) → the same whiteboard on both → hang up, "Writing your notes…" → the note; the phone fades away and the computer zooms in on Next actions. The sample business is Joe's B&B and the caller is Marc (made-up, like the dashboard preview). With less motion, the notes show still.

## How it works (`stages`)
- Heading: It filters. You answer. You show them.
- Sub: Most visitors only need an answer. Some need you. A few need to see it. minivoip handles all three in the same call.
- **It filters.** Your voice menu answers the easy questions: hours, prices, directions, or a link to the right page of your site. Recorded in your own voice. (Basic)
- **You answer.** Your phone rings, and so does your computer. Pick up on the go, or at your desk with a headset. Away? They leave a voicemail and you get an alert. (Basic)
- **You show them.** Share your screen in seconds, draw on a whiteboard together, or turn on video. The demo happens while they're still interested. (Premium)

## Plans (`plans`)
- Heading: Start with Basic. Grow into Premium. · Sub: One price a month. No per-minute charges.
- **Basic** · $2 / month · A business line without giving out your cell.
  Call button, call link and QR code · Voice menu in your own voice · Sends callers to the right page of your site · Rings your phone and your computer · Voicemail with an alert. CTA: Get my line
- **Premium** · $10 / month · Talk, show, close the deal.
  Everything in Basic · Share your screen in seconds · Draw together on a whiteboard · Video, and a meeting room for your team · Notes after each call, meeting and voicemail: a summary, what to do next, who said what. In your dashboard, up to 10 hours a month.
  No payments yet, so Premium starts with an email: "Leave your email. I'll write back and set you up." [you@business.com] **Get Premium** → "Thanks! I'll write to you soon to set up Premium." (`POST /premium`, the admin page's "Asked for Premium".)
- Note: Got a promo code? Enter it when you sign up and it's free.
- Basic never gets video, whiteboard or AI (Ken, 2026-10-24). The AI front desk is kept off the page (2026-10-31): the pitch is a real person.

## Maker
“I build software. I wanted people to reach me in one click from any of my websites and hear a real voice. Now my computer rings, I put on my headset, and I show them my screen right away. It's on all my sites.” Ken Dresdell, maker of minipass and minivoip.

## Ready in three steps (`steps`)
- Beside the steps: "Paste this on your site", the code `<a href="<this site>/call/your-business">Call us</a>`, and a picture of the orange Call us button it makes: "That's the button it makes. No website? Share the link, or print it as a QR code for your door."
1. **Record your menu.** Say hello and set the choices, right from your browser.
2. **Get the app.** The Android app rings like a real call. On a computer or an iPhone, use the web app.
   Beside it on a computer, a small QR code, "Scan for Android"; on a phone, the link "Get the Android app" instead.
3. **Add the button.** Paste one line on your site, or share your call link and QR code.

## Questions (`faqs`)
Only the worries a first visitor really has (Ken, 2026-10-31). Real questions will come in by call; add the ones that keep coming up, drop the ones nobody asks.
- **Can people call me from a regular phone?** Not yet. Calls come from your website, your call link or a QR code. A real phone number is planned as an add-on.
- **Will my phone ring like a normal call?** On Android, yes: the minivoip app rings with your ringtone and shows the call screen, even when your phone is locked. Computers ring while the app is open. On iPhone, for now you get a notification with a sound and answer by tapping it; a ringing iPhone app is next.
- **Does the visitor need to install anything?** No. They click the button and talk from their browser, after allowing the microphone.
- **Are calls recorded?** On Basic, never: only the voicemails people leave you. On Premium, yes while your notes are on, and you can turn them off. Callers are told first, in writing. The sound goes to two outside services to be written down and summarized, and a call's recording is then deleted. Your notes stay in your dashboard for a year, or until you delete them. (2026-11-04: notes can record calls, so the page says so before anyone asks.)
- Ending: Another question? Press Call and ask me. [Call] (minivoip's own line, in the call window; without the line: "Another question? Write to me", an email link)

## Final call and footer
- Heading: Let your customers reach a real person.
- Body: $2 a month. Set it up from your browser.
- CTA: Get my line · Call us now
- Footer: minivoip, part of the mini family, with minipass and minicrm. Get the Android app. Setup guide (`/install`). Contact: kdresdell@minipass.me

## Sign up page
- Title: Get your line · Sub: You need a promo code to get a line for now. No code yet? Write to kdresdell@minipass.me.
