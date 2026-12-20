# Familiar brand notes

In folklore, a familiar is a spirit bound to its master that keeps working while the master sleeps. The mark is a round-headed black cat with big, wide-open phosphor eyes, seen against a harvest moon: the agent stays awake and keeps working after you close the tab. (Until 0.1.4 the eyes were two block terminal cursors and the moon was lavender.)

## Files

| File | Use | Format |
|---|---|---|
| `media/activity.svg` | VS Code activity-bar icon | 24 x 24 viewBox, one colour, `currentColor` only |
| `docs/assets/brand/icon.svg` | Master app icon (source of `media/icon.png`) | 128 x 128 viewBox, full colour |
| `media/icon.png` | Marketplace and extension icon | 128 x 128 px PNG rendered from `icon.svg` |
| `docs/assets/brand/social-preview.svg` | GitHub social preview (source) | 1280 x 640 viewBox |
| `docs/assets/social-preview.png` | GitHub social preview upload | 1280 x 640 px PNG |
| `docs/assets/brand/preview-sheet.svg` | Review sheet: every asset at real sizes on light and dark | 1400 x 920 viewBox; not shipped |

Render with `resvg <in.svg> <out.png> -w <width>`, or with headless Chrome (open the SVG as the page at its own size and take a screenshot with a transparent background); the height follows the viewBox.

## Construction

- One geometry for every asset: the cat head is drawn on a 24-unit grid (`M12 6.6Q14.2 6.6 15.6 7.1L19.3 3.2Q20.6 1.9 21 3.7L21.6 8.6C23 10.6 23.3 13.6 22.7 16.2C21.8 20.6 17.6 22.8 12 22.8C6.4 22.8 2.2 20.6 1.3 16.2C0.7 13.6 1 10.6 2.4 8.6L3 3.7Q3.4 1.9 4.7 3.2L8.4 7.1Q9.8 6.6 12 6.6Z`): a round head with wide cheeks and small ears with blunt tips. The app icon uses it at scale 4, the social preview at scale 16.
- Eyes: two upright ellipses, radius 2.5 x 3 grid units, centred at (7.7, 14.8) and (16.3, 14.8). In colour assets each has a phosphor iris with a soft glow, a deep-teal pupil (radius 1.45 x 2.05, centre 0.15 right and 0.45 down) and one round catch-light (radius 0.85 at (8.6, 13.5) and (17.2, 13.5)), toward the moon.
- In `activity.svg` (and the Chat Panel marks `media/chat-panel-*.svg`, filled orange) the eyes are holes (`fill-rule="evenodd"`) with the catch-light left solid, so the icon takes the theme's foreground colour and the sidebar shows through the eyes.
- In the app icon and the social preview a harvest moon (circle, centre (17.2, 4.6), radius 6.6 grid units, with a soft amber halo of radius 9.2) sits behind the right ear. It is lit from the upper left: a radial gradient from `moon-light` to `moon-amber`, three soft maria and five craters in `moon-maria` with a `moon-honey` rim, clipped to the disc. The ear cuts across the moon, which keeps the silhouette readable where the black cat meets the night.

## Palette

| Token | Hex | Use |
|---|---|---|
| `cat` | `#05060B` | Cat silhouette |
| `night-950` | `#0A0C1A` | Tile and background, bottom of gradient |
| `banner` | `#0F1226` | Marketplace `galleryBanner.color` |
| `night-900` | `#1A1F4A` | Tile and background, top of gradient |
| `tile-edge` | `#343B74` | 2 px tile edge so the tile reads on dark pages |
| `rim` | `#3A4185` | Rim line around the cat where it meets the night |
| `moon-light` | `#FFD27A` | Moon, inner gradient stop (ΔE76 42.2 from `#D97757`) |
| `moon-honey` | `#FFB547` | Moon, middle stop and crater rims (ΔE76 39.4) |
| `moon-amber` | `#FF9A1F` | Moon, outer stop and halo (ΔE76 40.1); the same colour as `ui-orange` on dark themes |
| `moon-maria` | `#D88C1A` | Maria and crater floors (ΔE76 34.2) |
| `prompt` | `#C9CDF6` | Prompt text of the social preview |
| `phosphor` | `#5CF5A6` | Eyes (iris) and the prompt cursor; the accent of the brand assets |
| `pupil` | `#127A55` | Pupils |
| `catch-light` | `#EEF0FF` | The one round catch-light of each eye (same value as `text`) |
| `ui-orange` | `#FF9A1F` (dark themes), `#E86A00` (light themes) | In-product UI only: the Chat Panel group icon (`media/chat-panel-*.svg`) and the `familiar.otherFolder` bullet. ΔE76 from Anthropic's terracotta `#D97757` is about 40 and 35, so it is clearly a different colour (trademark rules in `CLAUDE.md`) |
| `text` | `#EEF0FF` | Headline on dark |
| `text-muted` | `#A3A9D9` | Secondary text on dark |

Contrast (WCAG 2.x relative luminance):

| Pair | Ratio | Requirement |
|---|---|---|
| `phosphor` on `cat` (eyes) | 14.5:1 | 3:1 graphic |
| `pupil` on `phosphor` (iris) | 3.8:1 | 3:1 graphic |
| Moon on `cat` (ears against moon), darkest to lightest: `moon-maria` to `moon-light` | 7.4:1 to 14.2:1 | 3:1 graphic |
| `text` on `banner` | 16.3:1 | 4.5:1 text |
| `text-muted` on `banner` | 8.1:1 | 4.5:1 text |
| Tile (`night-900` to `night-950`) on a white page | 15.7:1 to 19.4:1 | 3:1 graphic |
| `tile-edge` on a `#1E1E1E` dark page | 1.6:1 | decorative; on dark pages the moon and the eyes make the icon stand out |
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
- Keep `phosphor` for the eyes, the prompt cursor and other "awake" signals, and keep the moon's oranges to the moon (and `ui-orange` to in-product UI).
- Put the app icon on any background; the tile and its edge carry it on both light and dark pages.

## Don't

- Don't recolour the eyes to anything but `phosphor` with the `pupil` and one round catch-light in colour assets, and don't close them, add lids, or turn the catch-light into a star or sparkle: the eyes stay open and round.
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
