# Architecture

Nakhla Al Madina runs as one system: a mobile app (Android and iOS from one Flutter codebase), a backend API, and a web admin dashboard. All three share one database. Everything the customer sees (products, prices, banners, home layout, texts, pages, contact details, brand accent, countries and delivery rules) is stored in the database and edited from the dashboard. The app has no catalog or copy compiled into it except an offline fallback for first launch.

## 1. Stack decision

| Layer | Choice | Why |
|---|---|---|
| Mobile | **Flutter 3.50 / Dart 3.14**, Riverpod, go_router, dio, cached_network_image, flutter_secure_storage | One codebase for Android and iOS with native performance. Material 3 theming with light and dark modes and built-in RTL support (Arabic later). Mature Firebase plugins. |
| Backend | **Node.js ≥ 20 + TypeScript, Fastify 5, Zod** | Hostinger Business/Cloud plans run Node.js apps natively, so the backend can run on the plan the website already uses, with no separate server to buy. Fastify gives schema validation on every route, and Zod schemas also produce the OpenAPI document. |
| Database | **MySQL / MariaDB via Prisma 6** | MySQL is included with Hostinger hosting. Prisma gives versioned migrations, parameterised queries only (no string SQL), and typed models. |
| Admin dashboard | **React 19 + Vite + TypeScript + Mantine 8** | A rich component set (tables, forms, rich text, spotlight search, charts, dark mode). It is built to static files and **served by the backend at `/admin`**: one deployment and same-origin cookies, with no CORS for the dashboard. |
| Push | Firebase Cloud Messaging (optional) | Free and works for Android and iOS (via APNs). The server holds the service-account key. The app receives its Firebase client options at runtime from the API, so nothing is hard-coded. |
| Card payments | Tap Payments (optional) behind a provider interface | A GCC-native gateway supporting AED, SAR, KWD, BHD, OMR and QAR, KNET, mada, Apple Pay and cards, with a sandbox. Cash on delivery works with no gateway at all. |
| Email | SMTP (optional) | Works with Hostinger mailboxes or any provider. |

Alternatives considered: Laravel/PHP (also fits Hostinger; rejected because a single TypeScript stack for the API and admin, with schemas shared via OpenAPI, is simpler to maintain); Firebase/Supabase as the backend (rejected because they add an outside account and vendor lock-in, and data would leave the hosting the owner controls); React Native (Flutter has better out-of-the-box Material 3, dark mode and RTL, and more consistent rendering).

## 2. System overview

```mermaid
flowchart LR
  subgraph Phone
    A[Flutter app<br/>Android / iOS]
  end
  subgraph Hostinger["Hostinger (Node.js app)"]
    B[Fastify API<br/>/api/*]
    C[Admin dashboard<br/>/admin static files]
    D[(MySQL)]
    E[/uploads/ images<br/>/media/*/]
    F[Scheduler<br/>cron jobs]
  end
  G[Firebase FCM]
  H[Tap Payments]
  I[SMTP]
  A -- HTTPS JSON --> B
  C -- HTTPS JSON --> B
  B --> D
  B --> E
  F --> D
  B -- push --> G --> A
  B -- charges / refunds --> H
  H -- webhook --> B
  B -- reset codes, invites, alerts --> I
```

## 3. Data model (ER diagram)

Full schema: `backend/prisma/schema.prisma` (48 models). The core relationships:

```mermaid
erDiagram
  Category ||--o{ Category : parent
  Category ||--o{ ProductCategory : ""
  Product ||--o{ ProductCategory : ""
  Product ||--o{ ProductVariant : has
  Product ||--o{ ProductImage : has
  Media ||--o{ ProductImage : ""
  Product ||--o{ RelatedProduct : ""
  ProductVariant ||--o{ GroupPrice : ""
  ProductVariant ||--o{ TierPrice : ""
  ProductVariant ||--o{ CountryPrice : ""
  ProductVariant ||--o{ PriceSchedule : ""
  ProductVariant ||--o{ InventoryMovement : ""
  CustomerGroup ||--o{ Customer : ""
  CustomerGroup ||--o{ GroupPrice : ""
  Customer ||--o{ Address : ""
  Customer ||--o{ Cart : ""
  Cart ||--o{ CartItem : ""
  ProductVariant ||--o{ CartItem : ""
  Customer ||--o{ Order : places
  Order ||--o{ OrderItem : ""
  Order ||--o{ OrderStatusHistory : ""
  Order ||--o{ OrderNote : ""
  Order ||--o{ Payment : ""
  Order ||--o{ Refund : ""
  Coupon ||--o{ CouponRedemption : ""
  Campaign ||--o{ Coupon : ""
  Customer ||--o{ Favorite : ""
  Customer ||--o{ Review : writes
  Product ||--o{ Review : ""
  Customer ||--o{ PushToken : ""
  Notification ||--o{ CustomerNotification : ""
  Country ||--o{ DeliveryZone : ""
  Country ||--o{ CountryPrice : ""
  Role ||--o{ AdminUser : ""
  AdminUser ||--o{ AuditLog : ""
  Page ||--o{ PageVersion : ""
```

Configuration tables: `AppSetting` (brand, contact, social, store, payments, push client), `TextEntry` (every app string, by key and locale), `HomeSection`, `Banner`, `Page`, `Country`, `DeliveryZone`.

Security tables: `RefreshToken`, `LoginEvent`, `OneTimeToken` (password reset and invites), `AuditLog`.

## 4. Money, currencies and pricing

- **All money is stored as integers in minor units** of the currency: AED/QAR 2 decimals (fils, dirham), OMR/BHD/KWD 3 decimals (baisa, fils). There are no floats anywhere in the price path. Conversions use BigInt with round-half-up (`backend/src/lib/money.ts`).
- **Base prices are in AED**, exactly as on the website.
- Each GCC country has a **pricing mode**:
  - `AED` (default): customers in that country see and pay AED prices. No conversion happens.
  - `LOCAL`: prices in the local currency. The price comes from a per-product **country price override** set by the admin, or else from an **exchange rate the admin has explicitly entered and approved** (it is recorded with who approved it and when). If neither exists the product is shown as unavailable in that country. **No exchange rate is ever invented or fetched automatically.**
- Unit price resolution, per variant (`backend/src/lib/pricing.ts`):
  1. the country override (LOCAL mode) or the AED base price;
  2. the lowest of the active sale price, the customer-group price or group discount, and the quantity tier price;
  3. the best automatic promotion is applied, then the coupon on what remains;
  4. the free-delivery threshold is checked after discounts;
  5. tax is applied per country (rate, label, inclusive or exclusive, and whether it applies to delivery).

  **Tax ships at 0 % and must be set by the owner** (see OPEN_DECISIONS).
- The server always re-prices the cart; prices sent by the client are ignored (covered by a test).

## 5. Authentication and authorisation

| | Customers (app) | Admin team (dashboard) |
|---|---|---|
| Password hashing | argon2id | argon2id |
| Access token | JWT, 15 min, `aud=customer` | JWT, 15 min, `aud=admin` |
| Refresh token | Opaque random, stored as HMAC-SHA256 with a server pepper, 30 days, **rotated on every use** | Same, 7 days |
| Theft detection | Replaying a rotated token after a 20 s grace window revokes the whole session family | Same |
| Lockout | 5 failures → 15 min | 5 failures → 15 min |
| 2FA | n/a | Optional TOTP (secret AES-256-GCM encrypted at rest) |
| Revocation | Logout and password change revoke sessions | Every request checks that the account is active and the session family is still valid, so disabling a user takes effect immediately |

The app stores tokens in the Android Keystore / iOS Keychain via `flutter_secure_storage`.

**Admin permissions** are modules × actions (`view, create, edit, delete, export`) stored on roles. There are seven built-in roles (Super Admin, Manager, Order Staff, Inventory Staff, Content Editor, Support Agent, Read-only), and custom roles can be added. Team and role management is limited to Super Admins, and the last active Super Admin cannot be removed or disabled. Every admin write goes to the audit log with a before/after diff, with secrets redacted.

First run: the first Super Admin comes from `ADMIN_EMAIL`. If no password is supplied, a strong random one is generated, printed once, and must be changed at first sign-in. With no email, a one-time setup token is printed for `/admin/setup`.

## 6. API

- 186 operations. The full reference is generated from the route schemas: **`docs/openapi.json`**, with an interactive view at `/api/docs` on a running server.
- Groups: `public` (catalog, home, pages, bootstrap: no auth), `customer-auth`, `cart` (guests and customers), `customer` (profile, addresses, favourites, reviews, notifications), `orders`, `payments` (Tap webhook and return), and `admin-*` (auth, profile, team, catalog, media, inventory, orders, customers, reviews, marketing, content, settings, reports).
- Conventions:
  - JSON only, with errors shaped as `{ error, code, message }`.
  - All inputs are validated with Zod.
  - Public GET endpoints send ETags.
  - Checkout requires an `Idempotency-Key` header, so a retried request never creates two orders.
- `GET /api/public/bootstrap` gives the app everything it needs at launch: settings (brand accent, contact, social), enabled countries, the texts bundle, legal page list, payment availability and Firebase client options.

## 7. Mobile app

- Feature-first folders under `mobile/lib/features/*`, with Riverpod providers and repositories over a single dio client. The client handles token refresh with a single-flight lock and request retry, and sends an `Accept-Language` header.
- The theme is built from design tokens (`docs/DESIGN_SYSTEM.md`) plus the accent chosen in the dashboard. It supports light, dark and system modes and is RTL-ready.
- Offline: cached images; the last bootstrap (texts and settings) is cached so the app opens without network and shows a clear offline banner.
- Deep links: `nakhla://` (payment return, product, category, order) for in-app navigation and push taps.
- **The API base URL is a build-time setting** (`--dart-define=API_BASE_URL=…`, via `scripts/build_android.sh --api-url`). It is the only build-time configuration, and it contains no secrets.

## 8. Admin dashboard

React SPA in `admin/`, built to `admin/dist` and served by the backend at `/admin/`. Routes mirror the permission modules; menu items and buttons the user lacks permission for are hidden, and the API enforces the same permissions. The access token is kept in memory and the refresh token in `sessionStorage`. Global search (`Ctrl/⌘ K`), keyboard shortcuts, light and dark themes.

## 9. Background jobs

`node-cron` inside the API process (timezone Asia/Dubai):

| Job | When |
|---|---|
| Apply scheduled price changes | every minute |
| Send scheduled push campaigns | every minute |
| Abandoned-cart reminders (opt-in customers only) | hourly |
| Low-stock digest email | daily 08:00 |
| Expired token cleanup | daily |
| Database backup (mysqldump, gzip, retention) | daily 03:00 |

## 10. Hosting plan

The website `nakhlaalmadina.com` is hosted on **Hostinger** (`platform: hostinger` response header, Hostinger DNS). Hostinger Business and Cloud web-hosting plans include **Node.js web apps** and MySQL. The recommended deployment is:

- a subdomain such as `api.nakhlaalmadina.com`, set up as a Node.js app from this repository (build `npm run build`, start `npm start`);
- a MySQL database on the same plan;
- environment variables set in hPanel, with Let's Encrypt SSL.

The dashboard is then at `https://api.nakhlaalmadina.com/admin/`. If the current plan does not include Node.js apps, a Hostinger VPS (or any Node host with MySQL) runs the same build unchanged. Step-by-step guide: `docs/DEPLOYMENT.md`.

## 11. Security summary

HTTPS-only in production (the server refuses to start with an `http://` public URL; HSTS via Helmet) · Zod validation on every input · Prisma parameterised queries · rate limits (global, plus stricter limits on auth, checkout and coupons) · CORS restricted to the configured origins · Helmet CSP · uploads are verified by decoding the actual image, limited to JPEG/PNG/WebP/AVIF/HEIC and 8 MB, re-encoded to WebP (which strips EXIF/GPS and any embedded payload) and saved under random names · CSV-injection guard on exports · HTML sanitised on pages · logs redact credentials and personal data (no IP addresses or query strings) · no secrets in the repo or the app bundle · daily backups with a documented restore test. OWASP Top 10 review: `docs/QUALITY_AUDIT.md`.
