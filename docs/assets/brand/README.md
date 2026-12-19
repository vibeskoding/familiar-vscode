# Familiar brand notes

In folklore, a familiar is a spirit bound to its master that keeps working while the master sleeps. The mark is a black cat whose eyes are two block terminal cursors (`▮`), seen against a night moon: the agent stays awake and keeps working after you close the tab.

## Files

| File | Use | Format |
|---|---|---|
| `media/activity.svg` | VS Code activity-bar icon | 24 x 24 viewBox, one colour, `currentColor` only |
| `docs/assets/brand/icon.svg` | Master app icon (source of `media/icon.png`) | 128 x 128 viewBox, full colour |
| `media/icon.png` | Marketplace and extension icon | 128 x 128 px PNG rendered from `icon.svg` |
| `docs/assets/brand/social-preview.svg` | GitHub social preview (source) | 1280 x 640 viewBox |
| `docs/assets/social-preview.png` | GitHub social preview upload | 1280 x 640 px PNG |
| `docs/assets/brand/preview-sheet.svg` | Review sheet: every asset at real sizes on light and dark | 1400 x 920 viewBox; not shipped |

Render with `resvg <in.svg> <out.png> -w <width>`; the height follows the viewBox.

## Construction

- One geometry for every asset: the cat head is drawn on a 24-unit grid (`M3 1.5L9 6H15L21 1.5V16C21 20.5 17 23 12 23C7 23 3 20.5 3 16Z`). The app icon uses it at scale 4, the social preview at scale 16.
- Eyes: two 3 x 6 unit block cursors at x = 6 and x = 15, y = 12. Their edges fall on whole pixels at 16 px (2 x 4 px) and 24 px (3 x 6 px). At 16 px each eye has 2 px of head beside it, 4 px between the eyes, 4 px above, and at least 2 px below.
- In `activity.svg` the eyes are holes (`fill-rule="evenodd"`), so the icon takes the theme's foreground colour and the sidebar shows through the eyes.
- In the app icon and the social preview a moon (circle, centre (15, 4.5), radius 7 grid units, with a faint halo of radius 9) sits behind the right ear. The ear cuts across the moon, which keeps the silhouette readable where the black cat meets the dark night.

## Palette

| Token | Hex | Use |
|---|---|---|
| `cat` | `#05060B` | Cat silhouette |
| `night-950` | `#0A0C1A` | Tile and background, bottom of gradient |
| `banner` | `#0F1226` | Marketplace `galleryBanner.color` |
| `night-900` | `#1A1F4A` | Tile and background, top of gradient |
| `tile-edge` | `#343B74` | 2 px tile edge so the tile reads on dark pages |
| `rim` | `#3A4185` | Rim line around the cat where it meets the night |
| `moon-shade` | `#A9AFEA` | Moon, outer gradient stop |
| `moon` | `#C9CDF6` | Moon halo, prompt text |
| `moon-light` | `#DDE0FC` | Moon, inner gradient stop |
| `phosphor` | `#5CF5A6` | Cursor eyes and the prompt cursor; the only accent of the brand assets |
| `ui-orange` | `#FF9A1F` (dark themes), `#E86A00` (light themes) | In-product UI only: the Chat Panel group icon (`media/chat-panel-*.svg`) and the `familiar.otherFolder` bullet. ΔE76 from Anthropic's terracotta `#D97757` is about 40 and 35, so it is clearly a different colour (trademark rules in `CLAUDE.md`) |
| `text` | `#EEF0FF` | Headline on dark |
| `text-muted` | `#A3A9D9` | Secondary text on dark |

Contrast (WCAG 2.x relative luminance):

| Pair | Ratio | Requirement |
|---|---|---|
| `phosphor` on `cat` (eyes) | 14.6:1 | 3:1 graphic |
| `moon` on `cat` (ears against moon) | 13.1:1 | 3:1 graphic |
| `text` on `banner` | 16.3:1 | 4.5:1 text |
| `text-muted` on `banner` | 8.1:1 | 4.5:1 text |
| Tile (`night-900` to `night-950`) on a white page | 15.7:1 to 19.4:1 | 3:1 graphic |
| `tile-edge` on a `#1E1E1E` dark page | 1.6:1 | decorative; on dark pages the moon (`moon` 10.8:1 on `#1E1E1E`) and the eyes make the icon stand out |
| `cat` on `night-900` | 1.3:1 | decorative; the moon dome, the rim, and the eyes carry the silhouette |

## Clear space and minimum sizes

- Clear space around the app icon: at least 1/4 of its width on every side (32 px at 128 px).
- Clear space around the mark without a tile: at least the width of one ear (6 grid units, 1/4 of the mark).
- App icon minimum: 32 px. Below 32 px use the one-colour mark (`activity.svg`).
- One-colour mark minimum: 16 px. Never thinner strokes or extra detail for small sizes; the geometry is already pixel-fitted.
- Social preview: keep the mark and words inside the central 1200 x 560 px area.

## Do

- Use the provided files unchanged; scale them proportionally.
- Use the one-colour mark in a single theme foreground colour (light on dark, dark on light).
- Keep `phosphor` as the only accent, and use it only for cursors and "awake" signals.
- Put the app icon on any background; the tile and its edge carry it on both light and dark pages.

## Don't

- Don't recolour the eyes to anything but `phosphor` in colour assets, or give them pupils, lids, or shapes other than a block or underscore cursor.
- Don't add stars, sparks, bursts, asterisks, rays, or glitter around the mark.
- Don't put the full-colour mark on a mid-tone background without its tile.
- Don't stretch, rotate, outline, drop-shadow, or add gradients to the one-colour mark.
- Don't set the word "Familiar" in another typeface than Ubuntu Sans (fallback Noto Sans, DejaVu Sans) in brand assets.

## Trademark rules

Familiar is an independent open-source project. It works with a third-party AI coding tool but is not made, endorsed, or sponsored by its maker.

- No third-party product or company names (the AI tool, its maker, or their products) in any logo, brand asset, or asset file name. Name the tool only in running text, such as the README or the Marketplace description, as a compatibility statement ("works with ...").
- No spark, starburst, asterisk, or radiating-burst shapes in any asset.
- No terracotta or salmon oranges (near `#D97757`) and no warm creams or beiges (near `#F0EEE6` or `#FAF9F5`). Light tones in this palette are cool lavender (`#C9CDF6`, `#DDE0FC`, `#EEF0FF`).
- Original work only: do not trace or imitate other logos, and do not combine the mark with another product's logo.

## Marketplace header

Recommended `package.json` setting:

```json
"galleryBanner": { "color": "#0F1226", "theme": "dark" }
```

`#0F1226` sits between the tile's two gradient stops, so the tile and its `#343B74` edge stay visible on the banner, and `theme: dark` gives light header text (`#EEF0FF`-like white on `#0F1226`, 16.3:1).
