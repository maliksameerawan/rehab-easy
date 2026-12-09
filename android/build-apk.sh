#!/bin/bash
# Build the Rehab Easy debug APK with the Android build tools directly.
# (Gradle's daemon handshake fails in this sandbox, so this mirrors the
#  exact steps a debug Gradle build performs — same as RoadxSolutions.)
set -euo pipefail
cd "$(dirname "$0")"

SDK=~/workspace/roadxsolution-android/sdk
BT="$SDK/build-tools/34.0.0"
JAVA_HOME=~/workspace/rehab-easy-android/jdk-17.0.21.1+2
export JAVA_HOME
export PATH="$JAVA_HOME/bin:$PATH"

rm -rf build/gen build/classes build/dex build/compiled.zip build/app-unsigned.apk build/app-aligned.apk
mkdir -p build/gen build/classes build/dex app/build/outputs/apk/debug

# Manifest copy with the package attribute (needed by aapt2 link only).
sed 's|<manifest xmlns:android="http://schemas.android.com/apk/res/android">|<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.rehabeasy.app">|' \
  app/src/main/AndroidManifest.xml > build/AndroidManifest.xml

"$BT/aapt2" compile --dir app/src/main/res -o build/compiled.zip
"$BT/aapt2" link -o build/app-unsigned.apk \
  -I "$SDK/platforms/android-34/android.jar" \
  --manifest build/AndroidManifest.xml \
  --java build/gen \
  -A app/src/main/assets \
  --min-sdk-version 24 --target-sdk-version 34 \
  --version-code 2 --version-name 1.1 \
  build/compiled.zip

javac -encoding UTF-8 -cp "$SDK/platforms/android-34/android.jar" \
  -d build/classes \
  build/gen/com/rehabeasy/app/R.java \
  app/src/main/java/com/rehabeasy/app/MainActivity.java

# d8 8.2.2 rejects a bare directory as input — pass the .class files.
"$BT/d8" --min-api 24 --output build/dex $(find build/classes -name '*.class')

cd build
cp app-unsigned.apk app-with-dex.apk
zip -j app-with-dex.apk dex/classes.dex > /dev/null
"$BT/zipalign" -f 4 app-with-dex.apk app-aligned.apk
if [ ! -f ../debug.keystore ]; then
  keytool -genkeypair -keystore ../debug.keystore -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass android -keypass android \
    -dname "CN=Android Debug,O=Android,C=US"
fi
"$BT/apksigner" sign --ks ../debug.keystore --ks-pass pass:android \
  --key-pass pass:android --out app-debug.apk app-aligned.apk
cp app-debug.apk ../app/build/outputs/apk/debug/app-debug.apk
echo "BUILT: ../app/build/outputs/apk/debug/app-debug.apk"
"$BT/aapt2" dump badging ../app/build/outputs/apk/debug/app-debug.apk | head -n 12
"$BT/apksigner" verify --verbose ../app/build/outputs/apk/debug/app-debug.apk
ls -la ../app/build/outputs/apk/debug/app-debug.apk
