#!/usr/bin/env bash
# בונה את ג'רוויס לאנדרואיד (APK חתום) עם הכלים הרשמיים של Android SDK בלבד: aapt2, javac, d8, zipalign, apksigner.
# צריך: ANDROID_HOME עם platforms;android-36 ו־build-tools;36.0.0, ו־JDK 17 ומעלה.
# חתימה: JARVIS_KEYSTORE (קובץ .jks) ו־JARVIS_KEYSTORE_PASS. אם אין, נוצר מפתח חדש מחוץ למאגר (~/.jarvis-android).
# חשוב: עדכון של האפליקציה בטלפון עובד רק עם אותו מפתח חתימה. מפתח חדש = צריך להסיר ולהתקין מחדש.
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-/opt/android-sdk}"
BT="$SDK/build-tools/36.0.0"
PLATFORM="$SDK/platforms/android-36/android.jar"
VERSION_NAME="${VERSION_NAME:-1.0.0}"
VERSION_CODE="${VERSION_CODE:-1}"
OUT=build
rm -rf "$OUT" && mkdir -p "$OUT/classes" "$OUT/gen" "$OUT/dex"

echo "· משאבים"
"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/base.apk" -I "$PLATFORM" --manifest AndroidManifest.xml -A assets \
  --java "$OUT/gen" --min-sdk-version 29 --target-sdk-version 35 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" "$OUT/res.zip"

echo "· Java"
javac -encoding UTF-8 --release 17 -Xlint:-options -classpath "$PLATFORM" -d "$OUT/classes" $(find src "$OUT/gen" -name '*.java')

echo "· DEX"
"$BT/d8" --release --min-api 29 --lib "$PLATFORM" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')

echo "· אריזה"
cp "$OUT/base.apk" "$OUT/unsigned.apk"
(cd "$OUT/dex" && zip -q -X ../unsigned.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

echo "· חתימה"
KS="${JARVIS_KEYSTORE:-$HOME/.jarvis-android/jarvis-release.jks}"
if [[ -z "${JARVIS_KEYSTORE_PASS:-}" ]]; then
  PASS_FILE="$(dirname "$KS")/password"
  if [[ ! -f "$KS" ]]; then
    mkdir -p "$(dirname "$KS")"
    head -c 24 /dev/urandom | base64 | tr -d '/+=' > "$PASS_FILE"
    chmod 600 "$PASS_FILE"
    keytool -genkeypair -keystore "$KS" -storepass "$(cat "$PASS_FILE")" -keypass "$(cat "$PASS_FILE")" -alias jarvis \
      -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Jarvis, O=NURIEL OS" >/dev/null 2>&1
    echo "  נוצר מפתח חתימה חדש: $KS"
  fi
  JARVIS_KEYSTORE_PASS="$(cat "$PASS_FILE")"
fi
export JARVIS_KEYSTORE_PASS
"$BT/apksigner" sign --ks "$KS" --ks-pass env:JARVIS_KEYSTORE_PASS --ks-key-alias jarvis --out "$OUT/Jarvis-$VERSION_NAME.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/Jarvis-$VERSION_NAME.apk"
sha256sum "$OUT/Jarvis-$VERSION_NAME.apk" | tee "$OUT/SHA256.txt"
ls -la "$OUT/Jarvis-$VERSION_NAME.apk"
