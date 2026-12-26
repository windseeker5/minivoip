# minivoip Android app

The owner's app for Android: the same `/app` pages as the browser, in a web view, plus what a web page can't do:
ring like a phone call (ringtone until answered, call screen over the lock screen). See `docs/vision.md`.

- `CallService`: Firebase messages from the server (`push/fcm.go`), same JSON as the web push.
- `Ring`: the call notification (channel "Incoming calls", the phone's ringtone, repeating) and missed-call notes.
- `RingActivity`: the ring screen. Answer opens `/app?answer=<call>` with a secret pass only this app knows, and
  `phone.js` answers (only inside the app: a browser ignores `answer`); Decline posts
  `/app/calls/{id}/decline`.
- `MainActivity`: the web view, microphone and camera (video calls, the meeting room), and `window.MinivoipAndroid`
  (start, settings, clearRing, callEnded, callStarted, callStopped, takeAnswer). Only our own pages get the microphone and camera. Over the lock
  screen the page shows only the call, and Back leaves. File fields (the logo on the Account screen, a greeting's
  sound file) open the phone's own picker (`onShowFileChooser`, since 0.6). On Android 15 and later the app is drawn
  edge to edge: the page is padded by the status bar, the navigation bar and the keyboard (since 0.6).
- `CallAlive`: a service with a quiet "On a call" notification while a call or a meeting is on (`callStarted`,
  `callStopped`): without it, Android cuts off the microphone when the screen locks, in the call and in the notes.
- `Server`: posts with the web view's login cookie; starts Firebase with the settings from `GET /api/android/config`,
  so no `google-services.json` is built in.

## Build and publish

The app comes only from **Google Play** (Internal testing: family and friends). Use `/deploy`
(`.claude/skills/deploy/SKILL.md`). By hand:

```
cd android
ANDROID_HOME=~/Android/Sdk JAVA_HOME=/opt/android-studio/jbr ./gradlew bundleRelease
# 1. upload app/build/outputs/bundle/release/app-release.aab to Google Play (Internal testing), wait until it's available
# 2. then tell the app pages a new version is out ("Update to …"):
echo 0.6 > ../data/android/version   # the versionName you just built
```

Every "Get the Android app" button and the QR code use `/download/minivoip.apk`, which now sends people to
Google Play (`MINIVOIP_PLAY_URL` in `.env`: Play's invite link for testers; empty, the app's Play page). Internal
testing lets in only the Gmail addresses on its testers list: Ken adds each tester's (`docs/admin-cheat-sheet.md`). The
address never changes, so QR codes already shared keep working. In the app, "Update the app" opens Google
Play's update screen (`PlayStoreUpdate`). Bump `versionCode` and `versionName` in `app/build.gradle.kts` for each
new build: Google Play refuses a versionCode it has already seen.

**Signing key:** `android/release-keystore.jks`, passwords in `android/local.properties` (both gitignored). Back them
up: it is the upload key for Google Play. The server address is `SERVER` in
`local.properties` (default https://voip.dresdell.com).
