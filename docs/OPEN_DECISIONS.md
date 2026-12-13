# Open decisions: what the owner needs to decide or supply

Everything below was left configurable instead of being guessed. The system works without any of these items. Each one is a setting in the dashboard or an environment variable, so nothing needs a code change.

Legend: **Blocking for launch** = should be done before the app is published · *Optional* = improves the product

## A. Accounts and credentials you must supply (I did not create any accounts on your behalf)

| # | Item | Where it goes | Status |
|---|---|---|---|
| A1 | **Hosting access to deploy the backend** (Hostinger hPanel for the account that hosts nakhlaalmadina.com, or another Node.js + MySQL host) | `docs/DEPLOYMENT.md` | **Blocking.** The connected Hostinger account does not contain nakhlaalmadina.com, so nothing was deployed. |
| A2 | **Google Play Console** developer account (one-time USD 25) | Upload `nakhla-release.aab` | **Blocking** for Play Store |
| A3 | **Apple Developer Program** (USD 99/yr) + a Mac with Xcode | `docs/IOS_RELEASE.md` | **Blocking** for App Store |
| A4 | **Tap Payments** merchant account: secret key (server env `TAP_SECRET_KEY`) and publishable key (Dashboard → Settings → Payments) | env + dashboard | *Optional.* Until then only Cash on Delivery is offered and the card option is hidden. |
| A5 | **Firebase project** for push: service-account JSON (env `FIREBASE_SERVICE_ACCOUNT_B64`) + Android/iOS client options (Dashboard → Settings → Push) | env + dashboard | *Optional.* Without it, notifications still appear in the in-app inbox but are not pushed to the lock screen. |
| A6 | **SMTP mailbox** (e.g. a Hostinger email such as no-reply@nakhlaalmadina.com) | env `SMTP_*` | *Strongly recommended.* Needed for password-reset codes, team invites and new-order emails. |
| A7 | Your **admin email** for the first Super Admin | env `ADMIN_EMAIL` | **Blocking.** A strong password is generated and printed once at first start. |

## B. Business rules: decide and enter in the dashboard

| # | Decision | Current safe default | Where |
|---|---|---|---|
| B1 | **VAT**: rate, inclusive or exclusive, whether it applies to delivery, TRN on invoices. I did not assume UAE 5 % VAT because registration status determines it; please confirm with your accountant. | 0 %, no tax line | Countries; Settings → Store (TRN) |
| B2 | **Delivery fees, free-delivery threshold, minimum order** per country | 0 / none / 0 | Countries |
| B3 | **Delivery zones, time slots and delivery days** (e.g. Dubai, Sharjah, Abu Dhabi) | None configured, so checkout asks for no date or slot | Countries → Zones |
| B4 | **Which GCC countries to enable now.** The website names UAE, Oman, Qatar, Bahrain and Kuwait. | Only **UAE** enabled; the others exist but are switched off | Countries |
| B5 | For other countries: **price in AED or in local currency**? If local, enter country price overrides or an approved exchange rate. **No rate was invented.** | AED pricing | Countries |
| B6 | **Stock tracking**: the website does not track stock, so the import doesn't either. Turn on "Track stock" per product and enter quantities if you want automatic out-of-stock. | Not tracked; all products available | Products / Inventory |
| B7 | **Wholesale pricing**: a "Wholesale" customer group exists with no discount. Set group prices, tier prices or a group discount, and assign B2B customers. | No wholesale prices | Customers → Groups; Product → Pricing |
| B8 | Card payments and Cash on Delivery per country | COD on, card hidden until A4 | Countries |
| B9 | Whether product reviews need approval | Approval required | Settings → Store |

## C. Content only you can provide

| # | Item | Notes |
|---|---|---|
| C1 | **Privacy Policy, Terms & Conditions, Returns & Refunds, Delivery Information.** | These pages return 404 on the website, so they are created as **empty drafts** and are not shown in the app until published. **App stores require a privacy policy URL**, so this one is **blocking for store submission.** Use Dashboard → Pages, or a lawyer-approved text. |
| C2 | **Product descriptions, weight/size, packaging, origin, avocado variety** | The website has none, so none were invented. Fields are ready in each product. |
| C3 | **Higher-resolution product photos** | Website images are 512×512 px, which is fine on phones but soft on tablets. Rambutan has a white background while the others are transparent. Replace them in Media; the app updates automatically. |
| C4 | **High-resolution or vector logo** | The website logo is a 512 px background-removed WebP. The app icon is an original avocado mark (per the brief); the logo appears only in-app. |
| C5 | Home-screen **banners and promotions** | None created (no fake promotions). Add them under Marketing → Banners. |
| C6 | Marketing claims seen on the website ("4,000+ tons", "2,500 clients", "60,000+ subscribers", testimonials, the 0 % counters) | Not used in the app. The FAQ answer imported from the About page mentions "over 4,000 metric tons"; edit it in Pages → FAQ if this figure isn't current. |
| C7 | WhatsApp business number and Google Maps link | Empty, so the buttons are hidden until set (Settings → Contact). |
| C8 | Arabic translation | All texts are in the Text Manager and the app is RTL-ready. Arabic is not enabled because no translation was supplied. |

## D. Website fixes noticed (outside this project)

- The LinkedIn link on the website points to the **admin** URL (`…/company/110310449/admin/dashboard/`), which visitors cannot open. The app uses the public URL.
- The X (Twitter) icon links to `#`.
- The website has no privacy, terms or returns pages (404) and no payment method enabled in WooCommerce.

## E. Technical notes

- Release signing keystore: generated locally and **not committed**. Back it up (see `docs/RELEASE_SIGNING.md`). If it is lost, updates to the Play Store listing can't be signed with the same key (Play App Signing can recover with an upload-key reset).
- iOS could not be built or tested in this Windows environment. See `docs/IOS_RELEASE.md`.
