---
name: deploy
description: Release minivoip - the Android app (Google Play internal testing and the website download) and/or the server container - then git. Only when Ken types /deploy.
disable-model-invocation: true
---

# /deploy - release minivoip

Ken types `/deploy` (maybe with "android", "server" or a short note). Do every step, in order.
Talk to Ken in short plain English; stop only where a step says "Ken".

## 0. What ships
- Look at what changed on this branch vs `main` (`git diff main...`), plus anything not committed yet.
- **Android app** ships if anything under `android/` changed. **Server** ships if anything else that goes into the container changed (Go, pages, assets...). Ken can force one with "android" or "server".
- Run the project's tests and checks first (see CLAUDE.md / AGENTS.md); don't deploy on a red test.

## 1. Git first part
If on `main`, make a branch (CLAUDE.md: every change on its own branch). Commit the work.

## 2. Android app (skip if not shipping it)
The app comes from Google Play's internal test and from the website (`/download/minivoip.apk` serves `data/android/minivoip.apk`, the same Google-signed app, for testers with no Gmail on Play's list).
1. In `android/app/build.gradle.kts`: `versionCode` +1, `versionName` +0.1 (0.5 -> 0.6). Google Play refuses a versionCode it has already seen.
2. Build, always with Android Studio's Java (the system JDK breaks the build):
   ```
   cd android && ANDROID_HOME=~/Android/Sdk JAVA_HOME=/opt/android-studio/jbr ./gradlew bundleRelease
   ```
   Output: `android/app/build/outputs/bundle/release/app-release.aab`
3. **Google Play FIRST.** Do it yourself in Chrome (Claude in Chrome; Ken is logged in): Play Console, minivoip, Internal testing, Create new release, put the `.aab` in the file input (`file_upload`), 1-2 plain sentences of release notes in `<en-US>…</en-US>`, Next, Save and publish, confirm. Never ask Ken to upload it.
   Wait until it says **available to internal testers**.
4. The website's copy: Play Console, App bundle explorer, the new version, Downloads, **Signed, universal APK** (lands in `~/Downloads/<versionCode>.apk`). Check its signature matches (`apksigner verify --print-certs`), then `cp` it to `data/android/minivoip.apk`.
5. Then turn on "Update to …" in the app pages (live server folder, no restart needed):
   ```
   echo <versionName> > data/android/version
   ```
   Why this order: that button opens Google Play or downloads the file, so both must already have the new version.

## 3. Git second part (Ken asked /deploy to do this too)
Push the branch, open a PR with `gh`, `gh pr merge --squash --delete-branch`, back to an up-to-date `main`.

## 4. Server (skip if not shipping it) - always from up-to-date `main`, after the merge
```
cd ~/Documents/DEV && docker compose up -d --build minivoip
```
Check it answers (https://voip.dresdell.com) before saying it's done.

## 5. Tell Ken
One short message: what shipped (app version and/or server), and what changed for the people using it.
