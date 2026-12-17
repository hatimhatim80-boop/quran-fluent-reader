# Android recovery build

The previous distributed APK was built with an ephemeral Android Debug key on GitHub Actions. Android rejects in-place updates when the installed certificate differs. Never uninstall the existing application merely to work around signing.

This branch builds two different artifacts:
- `quran-fluent-reader-recovery-2026.12.17.apk`: temporary independent app (`app.lovable.p9444b7b6261c4f408a4fa03f717ae338.recovery`). It will not access the original app's private data. It is not intended as a permanent update channel.
- `quran-fluent-reader-original-key-required-unsigned.apk`: original application ID; must be signed with the original private key, preferably on the original Windows computer. Do not install unsigned. The version code is 2026121702.

To create an in-place update with the original Windows debug keystore, locate `%USERPROFILE%\.android\debug.keystore`. Compare its certificate with the original APK using Android build-tools `apksigner verify --print-certs old.apk` and Java `keytool -list -v -keystore ...`. Do not disclose the private key or passwords in chat. If the original key matches, use Android build-tools `zipalign -f -p 4 unsigned.apk aligned.apk` and then `apksigner sign --ks <original-keystore> --out quran-fluent-reader-update.apk aligned.apk`, then verify the new APK certificate against the old APK before installing. Use the actual key alias if the keystore contains more than one key. 
