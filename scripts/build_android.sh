#!/usr/bin/env bash
# Builds the signed Android release (APK for direct install, AAB for Google Play).
#
#   scripts/build_android.sh --api-url https://api.yourdomain.com
#
# Needs: Flutter, Android SDK, JDK 17, and mobile/android/key.properties
# (see docs/RELEASE_SIGNING.md). The API URL must be HTTPS for real phones.
set -euo pipefail
API_URL=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --api-url) API_URL="$2"; shift 2 ;;
    *) echo "Unknown option: $1"; exit 2 ;;
  esac
done
if [[ -z "$API_URL" ]]; then echo "Usage: $0 --api-url https://api.example.com"; exit 2; fi
if [[ "$API_URL" != https://* && "$API_URL" != http://10.0.2.2* ]]; then echo "The API URL must start with https:// (http is only allowed for the emulator)"; exit 2; fi
cd "$(dirname "$0")/../mobile"
[[ -f android/key.properties ]] || { echo "mobile/android/key.properties is missing. See docs/RELEASE_SIGNING.md"; exit 1; }
flutter pub get
flutter build apk --release --dart-define=API_BASE_URL="$API_URL"
flutter build appbundle --release --dart-define=API_BASE_URL="$API_URL"
mkdir -p ../dist
cp build/app/outputs/flutter-apk/app-release.apk ../dist/NakhlaAlMadina.apk
cp build/app/outputs/bundle/release/app-release.aab ../dist/NakhlaAlMadina.aab
echo "Built dist/NakhlaAlMadina.apk and dist/NakhlaAlMadina.aab for $API_URL"
