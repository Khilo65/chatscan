# ChatScan — the icon and the listing

**As built 2026-11-29.** The
sources are `brand/*.svg`; `sh brand/render.sh` regenerates every PNG listed
below (macOS: Chrome + sips). The PNGs are never edited by hand.

## The mark

The app's own camera screen, reduced to two shapes: **four framing corners
around a page.** The app shows no other picture (design note §9: "content is
the interface"), so the icon shows what the app does — frame a page, tap, and
it is a document.

- **Monochrome by design:** the design system's ink (`#0B0B0C`) as the tile,
  the corners and the page in white. No accent colour — the system's one green
  belongs to the "saved" check and nothing else.
- **The page has a folded top-right corner** (the "document" cue) and no text
  lines, so it stays legible at 20 px.
- **Two other candidates were drawn and set aside:** a page crossed by a scan
  line (read as a split card) and the corners alone (bold, but generic — any
  scanner or QR frame).

### Geometry (1024 canvas)

| Element | Value |
|---|---|
| Tile | 1024 × 1024, `#0B0B0C` |
| Corner brackets | a centred square of 560; its corners sit at 38.7 % of the radius, inside both iOS's squircle and a circle — so one file survives a product that crops to a circle |
| Bracket stroke · corner radius · arm | 48 · 50 · 142 (fine, the main icon) — 72 · 76 · 176 (bold, small sizes) |
| Page | 256 × 340, radius 22, fold 62 |

**Two weights.** The fine one (`brand/icon.svg`) wherever the icon is shown
about 64 px or larger: the iOS app icon and the Claude plugin icon.
The bold one (`brand/icon-small.svg`) wherever it is small: connector lists at
20–32 px, the favicon, and what the MCP server announces. The glyph alone
(`brand/glyph.svg`, bold, inside the adaptive-icon safe zone) is for
transparent uses.

## Where each file lives

| File | Size | Used by |
|---|---|---|
| `apps/mobile/assets/icon.png` | 1024, opaque | iOS app icon (the App Store rejects alpha) |
| `apps/mobile/assets/splash-icon.png` | 1024, glyph | a splash, once a standalone build sets one |
| `apps/mobile/assets/android-icon-{foreground,background,monochrome}.png` | 512 · 512 · 432 | the Android adaptive icon, ready for the day `app.json` grows an `android.adaptiveIcon` section (Android is not built yet; nothing references these files) — the glyph sits inside the 61 % safe zone |
| `apps/mobile/assets/favicon.png` | 48 | web |
| `.claude-plugin/icon.png` | 1024 | Claude plugin listing (512–2048 px required) |
| `packages/mcp/icon.png` | 512 | the README's image and the icon the server announces in its MCP handshake (`icons`, with the title "ChatScan") |

## Listing text

One description everywhere — the Claude plugin manifest and the marketplace:

> Lets your agent read the documents you scan with the ChatScan iOS app: browse
> projects and documents, open one page at a time — from a folder on your Mac.
> The app uploads nothing.

Tagline: **Scan documents with your phone. Let your own AI read them.**
App Store subtitle (30 characters at most): **Point, tap, done. Ask your AI.**

The plugin's README (`packages/mcp/README.md`) leads with the same words; the
engineering notes sit under a "Maintainer notes" divider.

## Verification record (2026-11-29)

- Every PNG checked with `sips` for size and the presence or absence of alpha
  (the table above); the transparent ones judged on grey with the safe-zone
  ring drawn around them.
- The candidates and both weights were judged at 150, 64, 48, 32, 28, 24 and
  20 px, tile-cropped and circle-cropped, before the weights were chosen.
- The built server's `initialize` reply carries `title: "ChatScan"` and a
  512 × 512 `image/png` icon (data URI, ~21 KB); an unreadable icon file
  leaves it out and the server still starts.
- `claude plugin validate .`, the installed copy, and the app launching with
  the new assets were checked when the assets were made.
- Not seen on a device: the app icon only appears in a standalone build, and
  this Mac cannot yet produce one (Xcode version); the splash is not
  configured.
