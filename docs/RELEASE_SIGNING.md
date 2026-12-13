# Android release signing

Every Android update must be signed with the **same key** as the first install.
Lose the key and installed phones can no longer update; you would have to
uninstall and reinstall (and on Google Play, request a key reset).

## Where the key is

| File | Location | Committed? |
|---|---|---|
| Keystore | `C:\Users\HP\nakhla-release-signing\nakhla-release.jks` | **Never** |
| Passwords | `mobile/android/key.properties` (and a copy `key.properties.backup` next to the keystore) | **Never** (git-ignored) |

- Alias: `nakhla`, RSA 4096, valid ~27 years.
- SHA-256 certificate fingerprint:
  `16:AA:CA:F0:C0:F8:7D:87:10:3B:7F:AB:68:F7:55:41:54:D8:B2:43:01:FA:72:F5:22:F1:AD:4B:67:B0:92:45`
  (needed later for Firebase / Google sign-in / Play App Signing).

## Back it up now

Copy the whole folder `C:\Users\HP\nakhla-release-signing\` to **two** safe places
(e.g. an encrypted USB drive and a password manager's file vault). Never email it
or put it in a shared drive without encryption.

## key.properties format

```
storePassword=...
keyPassword=...
keyAlias=nakhla
storeFile=C:/Users/HP/nakhla-release-signing/nakhla-release.jks
```

## Building

```
scripts/build_android.sh --api-url https://api.yourdomain.com
```

Outputs `dist/NakhlaAlMadina.apk` (install directly on phones) and
`dist/NakhlaAlMadina.aab` (Google Play upload). The release build refuses to
build without `key.properties`, so an unsigned or debug-signed release cannot
slip out.
