# 02 — Verified Product Catalog

Source of truth: `data/catalog.verified.json` (machine-readable, includes image SHA-256 hashes).
Verified **2026-12-13** from three independent sources, which agree exactly:

1. WooCommerce Store API `/wp-json/wc/store/v1/products?per_page=100` → 12 products
2. Each product page `/product/<slug>/` (price, category)
3. Visible Shop page listing ("Showing all 12 results")

## Products

| # | Name (exact) | Slug | Price AED | Minor units (fils) | Category | Image (original) |
|---|---|---|---|---|---|---|
| 1 | Avocado | avocado | 20.00 | 2000 | Fruits | 2026/04/Untitled-design-26.png |
| 2 | Garlic | garlic | 8.00 | 800 | Vegetable | 2026/04/Untitled-design-38.png |
| 3 | Grapes | grapes | 10.00 | 1000 | Fruits | 2026/04/Untitled-design-28.png |
| 4 | Green chili | green-chili | 9.00 | 900 | Vegetable | 2026/04/Untitled-design-36.png |
| 5 | India egg | india-egg | 140.00 | 14000 | Egg | 2026/04/Untitled-design-32.png |
| 6 | Kiwi | kiwi | 10.00 | 1000 | Fruits | 2026/04/Untitled-design-31.png |
| 7 | Mango | mango | 12.00 | 1200 | Fruits | 2026/04/Untitled-design-29.png |
| 8 | Orange | orange | 6.00 | 600 | Fruits | 2026/04/Untitled-design-27.png |
| 9 | Potato | potato | 3.00 | 300 | Vegetable | 2026/04/Untitled-design-34.png |
| 10 | Rambutan | rambutan | 15.00 | 1500 | Fruits | 2026/04/Untitled-design-30.png |
| 11 | Red onion | red-onion | 3.00 | 300 | Vegetable | 2026/04/Untitled-design-33.png |
| 12 | Tomato | tomato | 5.00 | 500 | Vegetable | 2026/04/Untitled-design-37.png |

Categories on the site: Fruits (6), Vegetable (5), Egg (1). No products are on sale (regular = sale = price).

## Mismatches and gaps found

| Item | Finding | Handling |
|---|---|---|
| Brief vs site | None: all 12 names, prices, categories and image files match the brief exactly | — |
| Descriptions | Empty in API **and** absent from product pages | Imported as empty; editable in dashboard; app hides the section |
| Weight / packaging / unit | Not published anywhere. "India egg" at AED 140 is almost certainly a tray/carton, not one egg, but the unit is not stated | Unit left unset; **owner must confirm units** (OPEN_DECISIONS) |
| SKU / barcode | None | Empty; admin can add |
| Stock quantity | Not managed (all simply "in stock") | Imported with stock tracking **off** (always available) so no invented numbers; admin can turn tracking on per product |
| Reviews | 0 for all | Nothing to import |
| Gallery | 1 image per product | 1 image each |
| Meat, Bulk Commodities | Categories do not exist, no products | Categories created, empty, hidden from home until products are added |
| Avocado | Only one avocado product | "Avocado" collection with that one product; admin can add varieties/sizes/origins |
| Duplicate media | Media library also contains `Untitled-design-28-1.png` and `-35.png` (unused) | Ignored; only images attached to products are imported |

## Image quality assessment

All 12 images are **512 × 512 PNG**, 85–394 KB, product cut-outs on transparent backgrounds.

- **Resolution:** adequate for list cards (shown ≤ 180 dp) and acceptable on the detail screen at phone width, but soft on large tablets and **below premium hero quality**. Recommend the owner supply ≥ 1200 px originals. No stock substitutes were used.
- **Rambutan** is the only image with an **opaque white background**: on dark theme it shows as a white square. The app places every product image on a soft rounded "produce tile" backdrop in both themes, which hides this; a transparent version is still recommended.
- **Green chili** is a thin diagonal subject with a lot of empty space; it reads small in a square card.
- Visual style is consistent across the set (photo-real cut-outs, soft shadow), which suits the design direction.

Local copies: `data/images/products/<slug>-1.png` (hash-verified in `catalog.verified.json`).

## Verification script

`backend/scripts/verify-catalog.ts` compares the database against both `catalog.verified.json` and the **live** Store API (names, prices, categories, image hashes) and exits non-zero on any difference. Results are recorded in `TEST_REPORT.md`.
