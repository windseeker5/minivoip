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

The app comes from two places with the same signature: **Google Play** (Internal testing, for Gmail
addresses on its list) and **the website** (`/download/minivoip.apk`, anyone, since 2026-12-25). Use `/deploy`
(`.claude/skills/deploy/SKILL.md`). By hand:

```
cd android
ANDROID_HOME=~/Android/Sdk JAVA_HOME=/opt/android-studio/jbr ./gradlew bundleRelease
# 1. upload app/build/outputs/bundle/release/app-release.aab to Google Play (Internal testing), Save and publish
# 2. Play Console, App bundle explorer, the new version, Downloads: "Signed, universal APK"
#    (signed with Google's app signing key, the same as Play installs); put it at ../data/android/minivoip.apk
# 3. then tell the app pages a new version is out ("Update to …"):
echo 0.7 > ../data/android/version   # the versionName you just built
```

Every "Get the Android app" button and the QR code use `/download/minivoip.apk`: the server hands out
`data/android/minivoip.apk` (without it, it sends people to Google Play, `MINIVOIP_PLAY_URL` in `.env`). Android
asks once to allow installs from the browser. The address never changes, so QR codes already shared keep working.
In the app, "Update the app" opens Google Play's update screen when Play installed it (`PlayStoreUpdate`), else
downloads the file again in the browser (`fromPlay` in `MainActivity`, since 0.7). Bump `versionCode` and
`versionName` in `app/build.gradle.kts` for each new build: Google Play refuses a versionCode it has already seen.

**Signing key:** `android/release-keystore.jks`, passwords in `android/local.properties` (both gitignored). Back them
up: it is the upload key for Google Play. The server address is `SERVER` in
`local.properties` (default https://voip.dresdell.com).
