# 03 — UI/UX and Market-Trend Research

**Method, stated honestly:** this review is based on the author's working knowledge of the listed apps' public, current-generation customer flows (as of late 2026) and of Material 3 / Apple HIG guidance. No app was installed or reverse-engineered for this document, and no layouts, assets or branding are copied. Findings are expressed as patterns, then translated into original decisions for Nakhla Al Madina.

Apps considered: Talabat (incl. Talabat Mart), Noon (Minutes), Instashop, Careem Quik, Carrefour UAE, Instacart, Blinkit, Swiggy Instamart, Ocado.

## 1. What is standard in 2026 (pattern → our decision)

| Area | Industry pattern | Nakhla decision |
|---|---|---|
| Navigation | 4–5 tab bottom nav; cart as tab or sticky bar; account last | Bottom nav: **Home · Categories · Favorites · Cart (badge) · Account**. Search lives in the Home header (one-handed reach) |
| Location | Delivery location chip at top-left of home, opens a sheet | "Deliver to" chip → country + saved address sheet. Country drives currency, fees, minimum order |
| Search | Full-screen search with recent + popular queries, instant results as you type, typo tolerance | Debounced (250 ms) server search on name/category/tags, recent searches stored locally, empty state with category shortcuts |
| Home | Hero carousel, category grid, horizontally scrolling product rails, promos interleaved | Admin-built sections from the Home Builder, rendered in order; **empty sections are not rendered** |
| Product card | Big image on soft tile, price prominent, **inline quick-add that morphs into a − qty + stepper** | Same mechanic, original styling: rounded 20 dp produce tile, price in Poppins bold, stepper morph with haptic tick |
| Sticky cart | Floating "View cart · N items · total" bar above bottom nav on browse screens | Floating cart bar on Home/Listing/Detail when cart is non-empty |
| Product detail | Large image, unit/weight under title, stepper + CTA pinned to bottom, related rail | Pinned bottom bar with stepper + Add to cart + Buy now; sections for description/weight/packaging are **hidden when empty** |
| Checkout | One page, address → slot → payment → place order; total always visible | Single scroll page with collapsible cards; Confirm button shows the server-calculated total |
| Delivery slots | Day chips + time-window chips | Day chips (next 7 days, per country rules) + windows configured by admin per zone |
| Reorder | "Order again" rail and a reorder button on past orders | "Buy again" on order detail; adds available items at **current** prices and explains any changes |
| Order tracking | Vertical timeline with timestamps, current step highlighted, push on each change | 7-step timeline + Cancelled state; push notification per status |
| Loading | Skeletons that match the final layout; no spinners on full screens | Shimmer skeletons per component |
| Errors/offline | Inline retry, cached content stays visible | Offline banner + cached last catalog; retry buttons; checkout blocked offline with clear message |
| Motion | Short (150–300 ms), purposeful; shared-element hero image to detail | Hero transition card → detail; 200 ms standard easing; respects "reduce motion" |
| Haptics | Light tick on add/stepper; success on order placed | Same |
| Dark mode | Designed dark surfaces, not inverted | Warm charcoal-green surfaces (see Design System) |
| RTL | Mirrored layout, Arabic-first in GCC | All layouts use directional padding; text manager supports `ar`; mirrored icons where meaningful |

## 2. B2B angle (unique to this business)

The website positions Nakhla as a supplier to hotels, restaurants and retail. Patterns borrowed from B2B grocery tools:
- **Customer groups** (retail / wholesale) with group price lists and minimum order quantities.
- **Quick reorder** of a previous order is more valuable to a restaurant buyer than discovery.
- **Order notes** and delivery instructions (e.g. receiving dock hours).
- Admin can create wholesale accounts manually.

## 3. Avocado priority

The avocado is the brand's hero (it is in the logo). Placement:
1. Home hero banner slot 1 defaults to the Avocado collection.
2. "Avocado Spotlight" section directly below the hero (renders even with one product, as a large feature card instead of a rail).
3. Avocado collection screen with its own banner, variety/origin/size chips (filters appear only when products carry those attributes).
4. "Pairs well with avocado" recommendations on the avocado detail page (admin-curated related products).
5. Admin: dedicated Avocado area + Avocado report.

## 4. Accessibility commitments

WCAG 2.2 AA contrast in both themes (verified numerically, see Design System), text scaling to 200% without clipped controls (layouts use flexible heights), 48 dp minimum touch targets, semantic labels on every icon button and image, focus order follows reading order, status conveyed by text not colour alone (stock, order status).

## 5. Things deliberately NOT done

- No dark patterns (pre-ticked add-ons, countdown pressure timers, hidden fees). Delivery fee and tax are shown before Confirm.
- No fake urgency badges ("Only 2 left!") unless stock tracking is on and the number is real.
- No invented ratings: ratings appear only when verified-purchase reviews exist.
