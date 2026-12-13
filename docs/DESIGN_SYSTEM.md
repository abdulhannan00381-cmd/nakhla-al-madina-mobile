# Design System — "Grove"

The Nakhla Al Madina design language. It's rooted in the brand colours extracted from the website (`#151D1B`, `#5A9232`, `#FF9D00`, `#9ACCB8`) and adjusted to pass WCAG AA in both themes. These tokens are implemented in `mobile/lib/core/theme/` and `admin/src/theme.ts`, and both must stay in sync with this file.

## 1. Colour roles

All ratios were computed with the WCAG 2.x formula (script output kept in `docs/test-evidence/contrast.txt`).

### Light theme
| Role | Hex | Use | Contrast |
|---|---|---|---|
| `primary` (avocado-700) | `#3F6B22` | Buttons, links, active nav, prices | 6.29:1 on white |
| `onPrimary` | `#FFFFFF` | Text on primary | 6.29:1 |
| `primaryContainer` | `#E6F0DC` | Selected chips, stepper bg | primary text 5.35:1 |
| `brandGreen` (decorative) | `#5A9232` | Illustrations, icon fills, large display only | 3.76:1 (non-text only) |
| `accent` (mango) | `#FF9D00` | Offer badges, highlights | `#151D1B` text on it 8.23:1 |
| `background` | `#FBF8F2` | Warm natural canvas | text 16.19:1 |
| `surface` | `#FFFFFF` | Cards, sheets | |
| `produceTile` | `#F2EFE6` | Backdrop behind product PNGs | |
| `onSurface` | `#151D1B` | Primary text | 17.16:1 |
| `onSurfaceVariant` | `#5C605F` | Secondary text | 6.38:1 (6.02 on bg) |
| `outline` | `#DBDCDC` | Dividers, borders | |
| `error` | `#B3261E` | Errors, out-of-stock | 6.54:1 |
| `warningText` | `#8A5A00` | Low stock text | 5.93:1 |

### Dark theme (designed separately, not inverted)
| Role | Hex | Use | Contrast |
|---|---|---|---|
| `background` | `#101613` | Deep warm green-charcoal | |
| `surface` | `#18211C` | Cards | |
| `surfaceHigh` | `#202B25` | Sheets, nav bar | |
| `produceTile` | `#26332B` + radial highlight `#33443A` | Gives transparent PNGs a soft lit backdrop so they don't float on black; also hides Rambutan's white box via a rounded inset | |
| `primary` | `#A8D07A` | Buttons, links, prices | 10.44:1 on bg |
| `onPrimary` | `#101613` | Text on primary | 10.44:1 |
| `primaryContainer` | `#2E4A1E` | Selected chips | |
| `accent` | `#FFB547` | Offer badges | 10.43:1 on bg |
| `onSurface` | `#E8EDE9` | Primary text | 15.46:1 (13.92 on surface) |
| `onSurfaceVariant` | `#A3ACA7` | Secondary text | 7.87:1 (7.08 on surface) |
| `outline` | `#33403A` | Dividers | |
| `error` | `#FFB4AB` | Errors | 10.79:1 |

**Admin accent choice (brand settings):** limited to a pre-validated palette of avocado, sage (`#2F6B5A` / `#9ACCB8`) and mango (`#8A5A00` / `#FFB547`). Each option has a light and a dark value that pass AA, so the admin cannot pick an illegible colour.

## 2. Typography

Brand fonts, taken from the website: **Poppins** for display and headings and **Manrope** for body and UI. Both are bundled under the SIL Open Font License, not fetched at runtime. Arabic falls back to the platform font. **IBM Plex Sans Arabic** is planned for the Arabic launch.

| Token | Font | Size / line height | Weight | Tracking |
|---|---|---|---|---|
| displayL | Poppins | 34 / 40 | 700 | −0.5 |
| headlineM | Poppins | 24 / 30 | 700 | −0.3 |
| titleL | Poppins | 20 / 26 | 600 | −0.2 |
| titleM | Manrope | 16 / 22 | 700 | 0 |
| bodyL | Manrope | 16 / 24 | 500 | 0 |
| bodyM | Manrope | 14 / 20 | 500 | 0 |
| labelL | Manrope | 14 / 18 | 700 | 0.1 |
| labelS | Manrope | 12 / 16 | 700 | 0.2 |
| price | Poppins | 18 / 22 | 700, tabular figures | 0 |

All sizes scale with the OS text size. Layouts are tested at 1.0, 1.3 and 2.0 text scale.

## 3. Spacing, radius, elevation

- **Spacing scale (dp):** 2, 4, 8, 12, 16, 20, 24, 32, 40, 56. Screen gutter is 20, the gap between cards is 12, and sections are 32 apart.
- **Radius:** chips 999 (pill), inputs 14, cards 20, sheets 28 (top corners), produce tile 18.
- **Elevation:** the design is flat-first. Cards use a 1 px outline in light mode and a tonal surface in dark mode. Shadows are used only on the floating cart bar and bottom sheets (`0 8 24 rgba(21,29,27,.12)`).
- **Touch targets:** at least 48×48 dp, including stepper buttons and favourite hearts.

## 4. Motion

| Token | Duration | Curve | Use |
|---|---|---|---|
| quick | 120 ms | standard | Pressed states, stepper count change |
| standard | 200 ms | emphasized decelerate | Add→stepper morph, chips |
| page | 300 ms | emphasized | Route transitions, shared-element product image |
| celebrate | 600 ms | spring | Order-placed check mark |

When the OS "reduce motion" setting is on, durations drop to 0 and the shared-element transition becomes a cross-fade.

Haptics: `selectionClick` on stepper changes, `lightImpact` on add to cart, and `mediumImpact` on order placed.

## 5. Components (mobile)

| Component | Spec |
|---|---|
| ProductCard | 1:1 produce tile (radius 18), with image `fit: contain` and 12% padding. Below it: name in titleM (2 lines max), unit/weight in bodyM variant (hidden when empty), price, and the quick-add button. The favourite heart sits top-right inside the tile. The stock badge sits top-left: "Out of stock" uses error colour with text. |
| QuickAdd / Stepper | A 40 dp "+" circle morphs into a `− n +` pill 112×40 in primaryContainer. The hit areas are 48 dp. |
| SectionHeader | titleL, plus a "See all" text button when the section has more items than it shows. |
| HeroBanner | 16:9 rounded 24 with a gradient scrim on the text side (scrim keeps text ≥ 4.5:1). Auto-advances every 5 s, pauses on touch, shows page dots. |
| AvocadoSpotlight | A large horizontal card with the brandGreen ring motif. With one product it shows a single feature card; with more it becomes a rail. |
| CartBar | Floating 56 dp bar in primary showing "N items · total · View cart", with 12 dp margin above the nav bar. |
| EmptyState | A line illustration in brandGreen, a title, one sentence and one primary action. All text comes from the Text Manager. |
| Skeleton | Shimmer blocks matching each component's geometry. In dark mode the base is `#202B25` and the highlight `#2A3730`. |
| ErrorState | Icon, message and a Retry button. The offline variant shows the cached-content notice. |
| StatusTimeline | A vertical stepper: done steps filled primary, the current step pulses once, future steps are outlined. Cancelled is shown in error colour. |

## 6. App icon & splash

The app icon is an original mark. It shows half an avocado with its seed, drawn as two nested rounded shapes and slightly rotated, in cream and avocado on an avocado-700 background. It isn't the website's badge logo, because a wordmark doesn't stay readable at 48 px. Assets are generated from `branding/icon.svg` by `scripts/generate_icons.py`:
- **Android:** adaptive icon (foreground and background layers), round and legacy densities, a monochrome themed icon, and the Play Store 512 px.
- **iOS:** full AppIcon set including the 1024 px.
- **Splash:** the mark centred on `#FBF8F2` in light mode and `#101613` in dark mode, using the Android 12+ splash API.

## 7. Screen designs

The key screen designs are produced as rendered screenshots of the implemented Flutter app in both themes, saved under `docs/design/` and `docs/test-evidence/`. Every screen is reviewed against this document before the UI counts as done. The checklist is in `QUALITY_AUDIT.md`.
