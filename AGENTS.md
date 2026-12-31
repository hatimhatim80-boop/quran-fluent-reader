# Project rules

- Android APKs are signed with the debug keystore backed up in the user's Files at `android-signing/quran-fluent-debug.keystore` (password `android`); restore it to `~/.android/debug.keystore` before building — a different key forces users to uninstall and lose local data.
- Each APK build passes a `GITHUB_RUN_NUMBER` higher than the last shipped build (versionCode): Capgo drops a previously applied OTA bundle only when versionCode changes.
- `vite.config.ts` stamps every production bundle with `VITE_OTA_BUNDLE_VERSION` (UTC `YYYY.MM.DD.HHMM`, same format as `public/updates/ota-manifest.json`) so the in-app update button never replaces a newer built-in bundle with an older OTA one.
- Inside the Android app the speech provider is always the native `NoorSpeech` plugin; availability is checked when the user taps and failures are shown with a reason — never hide the recitation control on a support probe.
