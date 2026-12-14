# Android emulator run (14 Dec 2026)

Release APK (`--dart-define=API_BASE_URL=http://10.0.2.2:4000`) on an Android 15
(API 35) Pixel 7 emulator, against the local backend and the migrated catalog.

| Step | Result | Screenshot |
|---|---|---|
| Launch, skip onboarding, home loads live sections, products, prices | Pass | 02-home.png |
| Add Avocado (AED 20.00) to cart from home | Pass | 03-cart.png |
| Checkout as guest asks to sign in; sign-in shows "Admin sign in" | Pass | 04-signin.png |
| Register new customer, then returns straight to checkout with name/phone/email prefilled | Pass | 05-register.png |
| Checkout: address, Cash on Delivery (card hidden: not configured) | Pass | 09-checkout-lower.png |
| Place order: NAM261200001, AED 20.00, stored in DB as COD | Pass | 10-order-placed.png |
| Track order: status timeline, items, totals, address, Buy again | Pass | 11-track.png |
| Restart app: customer session restored | Pass | 12-account.png |
| Account, then Admin sign in: admin panel loads inside the app | Pass after fix* | 13-admin.png |

\* The first attempt was blank: the server sent `upgrade-insecure-requests` while
serving plain HTTP, so the WebView requested scripts over HTTPS. The header is now
only sent when `PUBLIC_BASE_URL` is HTTPS.

Not tested here: signing in to the admin panel inside the app (needs the owner's
admin password), card payments (no provider keys), a real phone.
"Delivery: Free" reflects that no delivery fees are configured yet (OPEN_DECISIONS B2).
