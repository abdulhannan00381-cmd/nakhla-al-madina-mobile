# 01 — Website Analysis: nakhlaalmadina.com

Verified on **2026-12-13** by direct HTTP requests (raw captures in `research/`, not shipped).

## 1. Platform and hosting

| Item | Finding | Evidence |
|---|---|---|
| CMS | WordPress + Elementor (kit post 9) + WooCommerce | `wp-json` link header, `/wp-content/uploads/elementor/css/post-*.css` |
| Hosting | **Hostinger** (shared/cloud web hosting, LiteSpeed + Hostinger CDN "hcdn") | response headers `platform: hostinger`, `server: hcdn`, `x-litespeed-cache` |
| DNS | Hostinger nameservers `ns1/ns2.dns-parking.com`; A records 145.79.24.67, 145.79.29.105 | `nslookup` |
| Mail | `mail.nakhlaalmadina.com` (Hostinger mail) | MX record |
| SSL | Valid HTTPS, HTTP/3 advertised | `alt-svc: h3` |
| Store API | `/wp-json/wc/store/v1/products?per_page=100` returns all 12 products (default page size 10) | `research/products.json` |

## 2. Site structure

Published WordPress pages (from `/wp-json/wp/v2/pages`): Home (13), About Us (47), Services (64), Contact Us (96), Cart (190), Checkout (191), My account (192), Shop (232).

Main navigation: **Home · About Us · Shop · Contact Us** (Services exists but is not in the menu).

**Pages that do NOT exist** (HTTP 404): Privacy Policy, Terms and Conditions, Return/Refund Policy. The app requires these screens, so their text must be supplied by the business (recorded in `OPEN_DECISIONS.md`). The app ships with these pages editable in the dashboard and **unpublished** until text is provided; the app hides links to unpublished pages.

## 3. Company facts (verbatim from the site)

- Legal name: **Nakhla Al Madina Foodstuff Trading LLC**, Dubai
- Address: **Shop No. 68, Block No. 2, Aweer Fruits & Vegetables Market, Dubai, UAE** (Contact page)
- Email: `info@nakhlaalmadina.com` · Phone: `+971 509334538` · Hours: Mon–Sat 09:00–18:00
- Social links (header, every page) — imported into brand settings:
  - Facebook `https://www.facebook.com/NakhlaAlMadinaFoodstuff`
  - Instagram `https://www.instagram.com/nakhlalmadina/`
  - YouTube `https://www.youtube.com/@NakhlaAlMadina`
  - TikTok `https://www.tiktok.com/@nakhla.almadina.f`
  - LinkedIn: the site links to `.../company/110310449/admin/dashboard/`, which is the **admin** URL and only works for page admins. The app uses the public form `https://www.linkedin.com/company/110310449/` (flagged in `OPEN_DECISIONS.md`; the website link should also be fixed).
  - The Contact page's second icon row (incl. X/Twitter) links to `#` placeholders; X is not imported.
- Tagline: "Providing Nature's Finest Harvest to the GCC"
- Delivery markets: UAE, Oman, Qatar, Bahrain, Kuwait
- Services: Fresh Fruit Supply, Vegetable Distribution, Raw Meat Wholesale, Bulk Commodities (grains, pulses, rice), Cold Chain Logistics, GCC Exporting
- Customers: hotels, restaurants, retail markets (B2B bulk) — informs the wholesale customer group feature.

### Content NOT imported (template filler or unverifiable)
| Content | Reason |
|---|---|
| "Curae augue duis ante…", "Egestas viverra fusce…" | Latin placeholder text from the Elementor template |
| Testimonials (3 named people) | Cannot verify they are real customers; template-like |
| "Years of Experience 0+", percentage counters all "0%" | Counters not configured |
| "4,000+ Tons", "2,500 satisfied clients", "60,000+ subscribers" | Marketing claims that are inconsistent between pages; left for the owner to confirm before use |
| Team photos, partner logos ("Josie Farms", Brand-1..5) | Template assets, not company assets |

The About-page FAQ (6 Q&As) is real business copy and **is** imported as the initial FAQ content (editable).

## 4. Brand (extracted from Elementor kit CSS `post-9.css`)

| Token | Hex | Use on site |
|---|---|---|
| primary | `#151D1B` | Headings, links (near-black green) |
| secondary | `#5A9232` | Brand green |
| text | `#6E7271` | Body text |
| accent | `#FF9D00` | Buttons (orange) |
| `2db06a9` | `#384D48` | Button hover (deep green-grey) |
| `2d69694` | `#9ACCB8` | Sage tint |
| `651faef` / `a954db2` | `#F0F1F1` / `#DBDCDC` | Light surfaces / borders |

Fonts: headings **Poppins** (600–700, tight tracking), body/UI **Manrope** (500). Figtree, Inter and Gochi Hand are also loaded but used only in template widgets.

**Logo:** `wp-content/uploads/2026/6/6/cropped-logo-removebg-preview-e1763921835150.webp`, 512×512 WebP with transparency: an avocado and mango inside a green leaf badge with the wordmark "NAKHLA AL MADINA". The filename shows it was produced with an online background remover (preview quality). It is usable for in-app display at small sizes but **a high-resolution or vector original is needed** for print-quality store assets → `OPEN_DECISIONS.md`. The app icon is a separate original avocado mark (as the brief requires).

## 5. Shop and checkout behaviour

- Shop lists 12 products, page-size choices 8/12/18/24, category filter (Egg, Vegetable, Fruits).
- Sort options: default, popularity, average rating, latest, price low→high, price high→low, title A→Z, title Z→A. **The mobile app reproduces this exact list.**
- Product page: name, price (shown as "د.إ 20.00"), quantity, Add to cart, category, Reviews tab (0 reviews), related products (same category). No description, weight, packaging, SKU, gallery or stock count.
- Checkout redirects to cart when empty (302). The Store API cart reports **no payment methods enabled** and no shipping rates configured; the website cannot currently take payment online.
- Customer accounts exist via WooCommerce "My account" (not migrated: no customer data is accessible or needed).

## 6. Images

12 product images, each **512×512 PNG**, transparent background except **Rambutan** (opaque white square). Full assessment in `02_CATALOG.md`. Marketing photography in the media library has stock-agency-style filenames (e.g. `...-2026-01-08-23-55-08-utc-scaled.jpg`); its license cannot be verified, so it is **not** reused in the app.

## 7. Implications for the app

1. Prices are AED, 2 decimals → stored as integer fils (`2000` = AED 20.00).
2. No descriptions/weights → fields ship empty; product detail hides empty sections.
3. Meat and Bulk Commodities categories are created empty and hidden on the home screen until products exist.
4. Hosting is Hostinger → architecture must fit Hostinger web hosting (Node.js app support + MySQL), see `ARCHITECTURE.md`.
5. Legal pages must be supplied by the owner.
