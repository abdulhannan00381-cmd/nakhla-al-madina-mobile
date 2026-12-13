# iPhone (iOS)

The app is one Flutter codebase (`mobile/`). The iOS project is in `mobile/ios`
and builds from the same code as Android, but Apple only allows building on a
**Mac with Xcode**, and only allows installing apps signed by an Apple account.
Nothing for iOS was built on this Windows machine.

## Options without the public App Store

| Option | Needs | Notes |
|---|---|---|
| TestFlight | Apple Developer Program ($99/yr), a Mac (or a cloud Mac CI such as Codemagic) | Up to 10,000 invited testers via link; builds expire after 90 days |
| Ad Hoc | Same as above | Register each iPhone's UDID (max 100/yr), then install from a link |
| Xcode + free Apple ID | A Mac and cable | Only your own phone; expires every 7 days |
| Web app (Add to Home Screen) | Hosting only | `flutter build web --dart-define=API_BASE_URL=https://...` and host `mobile/build/web`; open in Safari → Share → Add to Home Screen |

## Building on a Mac

```
cd mobile
flutter pub get
cd ios && pod install && cd ..
open ios/Runner.xcworkspace   # set Team + Bundle ID com.nakhlaalmadina.app under Signing & Capabilities
flutter build ipa --release --dart-define=API_BASE_URL=https://api.yourdomain.com
```

Upload `build/ios/ipa/*.ipa` with Xcode Organizer or Transporter to App Store
Connect, then add testers in TestFlight. The API must be HTTPS (iOS blocks plain HTTP).
