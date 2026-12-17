# devcoach: the logo

A graduation cap on a terminal. The cap has the colour of "coach", the terminal the colour of "dev".

## Which file

| You need | Use |
|---|---|
| The logo on a light page | `logo/devcoach-light.svg` |
| The logo on a dark page | `logo/devcoach-dark.svg` |
| The logo with the name, as a picture | `logo/png/devcoach-with-name-light.png`, `…-dark.png` |
| One colour only | `logo/devcoach-black.svg`, `logo/devcoach-white.svg` |
| 16 px, on a page whose colour you know | `logo-16px/` |
| An icon on its own: a store, an avatar, a tab | `icon/devcoach-icon.svg`, below 48 px `icon/devcoach-icon-small.svg` |
| The same icon on white, when black does not fit | `icon/devcoach-icon-white.svg`, below 48 px `icon/devcoach-icon-white-small.svg` |
| The Mac's Dock, in each theme | `icon/mac-dock-dark.svg`, `icon/mac-dock-light.svg` |
| The Mac's menu bar | `icon/mac-menu-bar.svg` (black: the system colours it) |
| The Windows taskbar and notification area, in each theme | `icon/windows-taskbar-…`, `icon/windows-notification-area-…` |

Every SVG has PNGs beside it, in `png/`, with a transparent background; the number is the size.

## Colours

| | On light | On dark |
|---|---|---|
| Cap, "coach" | `#0d9488` | `#5eead4` |
| Terminal, "dev" | `#111827` | `#eceef1` |
| The icon's tile, top to bottom | `#ffffff` to `#e9edf0` | `#2b2d30` to `#17181b` |

## Rules

- Beside the name the logo has no tile. Alone, on a colour we do not choose, it has one.
- The prompt is a hole: it shows the page behind it. Only the Windows icons fill it.
- Do not shrink the big drawing to 16 px, use the one drawn for it.
- Do not stretch it, turn it, or swap the two colours.
- In a terminal and in plain text the sign is 🎓.

## Where it comes from

`scripts/logo/shapes.mjs` is the only place to change. Then:

```sh
npm run logo                          # the SVGs, the app's page, the lesson card
node scripts/logo/build.mjs --png     # the PNGs too (needs Playwright)
npm run logo:sheet                    # a picture of them all in place, light and dark (the same)
```

`tests/logo.test.ts` fails when a file is stale.
