# Admin Feature Research

**Method:** comparison of the admin panels of Shopify, WooCommerce, Magento/Adobe Commerce, BigCommerce, Saleor and Medusa, plus grocery-vendor tools (Talabat/Noon/Instashop partner portals as publicly described). Based on the author's knowledge of these products' current admin features; not a hands-on audit of each.

Legend: ✅ standard in that platform · ◐ via app/extension or partial · — absent.
Decision: **Build** = in this release · **Defer** = documented reason.

## Feature matrix

| Feature | Shopify | Woo | Magento | BigC | Saleor | Medusa | Decision |
|---|---|---|---|---|---|---|---|
| Products with variants & units | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** (variants with unit: kg, g, box, tray, crate, piece, bunch, pack) |
| SKU / barcode | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** (per variant) |
| Multi-image, drag reorder | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** |
| Duplicate product | ✅ | ◐ | ✅ | ✅ | — | — | **Build** |
| Bulk edit / bulk status | ✅ | ✅ | ✅ | ✅ | ◐ | ◐ | **Build** (status, category, featured, price %) |
| CSV import / export | ✅ | ✅ | ✅ | ✅ | ◐ | ◐ | **Build** (dry-run preview before import) |
| Draft / active / archived | ✅ | ✅ | ◐ | ◐ | ✅ | ✅ | **Build** |
| Trash & restore | ◐ | ✅ | — | — | — | — | **Build** (soft delete) |
| Tags | ✅ | ✅ | ◐ | ◐ | ✅ | ✅ | **Build** |
| Related products control | ◐ | ✅ | ✅ | ✅ | — | — | **Build** |
| Min / max order qty | ◐ | ◐ | ✅ | ✅ | — | — | **Build** |
| Customer-group / tiered pricing | ◐ (B2B plan) | ◐ | ✅ | ✅ | ◐ | ✅ | **Build** (group prices + quantity tiers) |
| Scheduled price / sale | ◐ | ✅ | ✅ | ◐ | ◐ | ✅ | **Build** (sale price with start/end) |
| Per-country price | ✅ (Markets) | ◐ | ✅ | ✅ | ✅ | ✅ | **Build** (per-country override) |
| Nested categories, image, ordering | ◐ (collections) | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** + safe delete |
| Media library with reuse & alt text | ✅ | ✅ | ◐ | ◐ | ◐ | ◐ | **Build** |
| Inventory with adjustment history | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | **Build** (reason codes) |
| Low-stock alerts | ◐ | ✅ | ✅ | ✅ | ◐ | ◐ | **Build** |
| Out-of-stock behaviour | ✅ | ✅ | ✅ | ✅ | ◐ | ◐ | **Build** (hide / show unavailable / backorder) |
| Multi-warehouse | ✅ | ◐ | ✅ | ◐ | ✅ | ✅ | **Defer** — single Aweer location today; schema keeps stock on variant so it can be split later |
| Order filters, search, saved views | ✅ | ◐ | ✅ | ✅ | ✅ | ◐ | **Build** |
| Order timeline + internal notes | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** |
| Edit order before shipping | ✅ | ✅ | ◐ | ✅ | ✅ | ✅ | **Build** (up to Packed) |
| Partial / full refund | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** (gateway refund where supported, manual record for COD) |
| Invoice & packing slip PDF | ◐ | ◐ | ✅ | ✅ | ◐ | — | **Build** |
| Bulk status update | ✅ | ✅ | ✅ | ✅ | ◐ | — | **Build** |
| CSV / Excel export | ✅ | ✅ | ✅ | ✅ | ◐ | ◐ | **Build** |
| Delivery zones & slots | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | **Build** (grocery tools treat as core) |
| Customer profile, LTV, notes, groups | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | **Build** |
| Manual customer creation | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** |
| Coupons (%, fixed, min spend, limits) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** |
| Automatic discounts | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | **Build** (cart-level rules) |
| Free-shipping threshold | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | **Build** (per country) |
| Banners with schedule | ◐ (theme) | ◐ | ◐ | ✅ | — | — | **Build** |
| Push campaigns, segments, schedule | ◐ (apps) | ◐ | ◐ | ◐ | — | — | **Build** (FCM) |
| Abandoned cart reminders | ✅ | ◐ | ✅ | ✅ | — | — | **Build** (push for logged-in users with a token) |
| Reports & charts with export | ✅ | ✅ | ✅ | ✅ | ◐ | ◐ | **Build** |
| Global search + shortcuts | ✅ | ◐ | ◐ | ◐ | ✅ | ◐ | **Build** (Ctrl/⌘+K) |
| Staff accounts + custom roles | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | **Build** (permission matrix) |
| Audit log with before/after | ◐ | ◐ | ✅ (commerce) | ◐ | ◐ | — | **Build** |
| 2FA (TOTP) | ✅ | ◐ | ✅ | ✅ | ◐ | — | **Build** |
| Sessions & login history | ✅ | — | ◐ | ◐ | — | — | **Build** |
| Content pages w/ versions | ✅ | ✅ | ✅ | ✅ | ✅ | — | **Build** (draft/publish + history) |
| Text / translation manager | ✅ | ◐ | ✅ | ◐ | ✅ | ◐ | **Build** |
| Home layout builder | ✅ (theme editor) | ◐ | ◐ | ✅ | — | — | **Build** |
| Gift cards | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | **Defer** — not part of the business model; no legal/accounting rules supplied |
| Subscriptions / recurring orders | ◐ | ◐ | ◐ | ◐ | — | ◐ | **Defer** — "Buy again" covers the B2B need now; recurring billing needs gateway tokenisation decisions |
| Multi-language storefront | ✅ | ◐ | ✅ | ✅ | ✅ | ◐ | **Build structure** (en now, ar-ready); Arabic copy must be supplied |
| Loyalty points | ◐ | ◐ | ◐ | ◐ | — | — | **Defer** — no program defined by business |
| Marketplace / multi-vendor | — | ◐ | ◐ | — | ◐ | ◐ | **Out of scope** (single seller) |

## Admin UX standards adopted
- Every destructive action uses a confirm dialog naming the object; delete is soft where data matters.
- Optimistic table filters reflected in the URL (shareable, saved views).
- Empty states with a primary action ("No coupons yet — Create coupon").
- Responsive: sidebar collapses to a drawer below 900 px; tables become cards on phones.
- Light / dark / system themes.
