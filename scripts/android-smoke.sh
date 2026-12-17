#!/usr/bin/env bash
set -euo pipefail
apk="$1"
pkg="app.lovable.p9444b7b6261c4f408a4fa03f717ae338"
adb install -r -g "$apk"
adb logcat -c
adb shell am force-stop "$pkg"
adb shell am start -W -n "$pkg/.MainActivity"
for i in $(seq 1 12); do
  sleep 5
  if ! adb shell pidof "$pkg" | grep -q '[0-9]'; then
    echo "Native process was not running"
    adb logcat -d -t 1000
    exit 1
  fi
  if adb shell uiautomator dump /sdcard/qfr-ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/qfr-ui.xml > /tmp/qfr-ui.xml; then
    if grep -q 'بوابة التحفيظ' /tmp/qfr-ui.xml; then
      echo "PASS: Android APK opened home and memorization portal is visible"
      exit 0
    fi
  fi
done
echo "Android home screen could not be verified"
cat /tmp/qfr-ui.xml 2>/dev/null || true
adb logcat -d -t 1500
exit 1
