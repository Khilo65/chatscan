# ChatScan capture flow — Projects → Documents → Pages

- **Status:** As built. This note is the app's design spec: the flow (Part A),
  the design system (Part B), agent mode (Part C), protecting the library
  (Part D) and document types (Part E). Where Part B conflicts with the visual
  details in §2–§4, Part B wins.
- **Date:** 2026-11-23; amended as built through 2026-11-29.
- **Reads:** `packages/mcp/README.md` (the synced-folder layout the app writes).

## 0. What this flow is

ChatScan is a **general document capture app**: scan and organize any document — paper, forms, notes — grouped into **Projects → Documents →
Pages**. The approved UX decision this note encodes:

1. **Onboarding, first launch only** — three lightweight cards, the third
   collects the first project's name, then straight into the camera. Never
   again (persisted flag).
2. **Camera-as-home** — after onboarding the app opens straight into the
   camera, every time. The camera never closes during a capture run: finishing
   a document saves it, auto-increments the chip, and keeps shooting.
3. **One button to finish** — `[▣ Finish]` is the only commit control. Zero
   modals, zero navigation away from the camera.
4. Documents auto-name ("Document 3"); renaming happens later, in document
   detail only. All user-facing copy is document-language: Project /
   Document / Page. The app's own copy never names a use case.

The AI surface stays *out* of the app: the app scans and organizes, and the
user's own AI reads the synced folder through the ChatScan plugin on their Mac
(Part C). Document detail only points the way ("Connect your AI", §19).

## 1. Information architecture and storage model

In-app IA (UI language) over the storage layer:

```
Project  (name, createdAt, documentIds[])
  └─ Document  (storage id doc-00N, display name "Document N",
                status draft|finished, projectId, pageIds[])
       └─ Page  (StoredPage: content-addressed
                 enhanced JPEG + retained original, ≤1600px, EXIF-free)
```

- **A document ≅ one manifest.** The document's storage id (`doc-001`,
  `doc-002`, …; `exam-00N` for older ones) is the manifest's `examId`
  (`CaptureManifest` in `packages/schema`, which the app and the plugin
  share).
- **In-progress document** = the draft document the camera is currently
  filling. At most one per app (the one the camera has active).
- **Persistence:** everything above lives in the AsyncStorage store under
  `@chatscan/capture-store/v2` (bumped from v1; see §7), including
  `activeProjectId` + `activeDocumentId` — so a relaunch resumes the camera
  and the in-progress document exactly as left.

### 1.1 Synced folder — the app → Mac bridge

The app mirrors its finished documents into a folder laid out the way the
ChatScan plugin reads them (`packages/mcp/README.md`, "Synced-folder layout"). This is the only way anything leaves the phone.

```
<Documents>/ChatScan/index.json                                 advisory: display names
<Documents>/ChatScan/<project id>/<document id>/manifest.json   the document manifest
<Documents>/ChatScan/<project id>/<document id>/pages/<blobHash>.jpg
```

- **What:** finished documents with at least one page. A draft is not
  mirrored — its manifest would change with every capture — and a project
  without such a document gets no folder. Pages are the enhanced JPEGs the
  manifest names.
- **When:** after every persisted store change, once the store has loaded
  (`src/lib/sync.ts`). Unchanged content is never rewritten, so an unchanged
  store costs no writes.
- **Folder names are ids** (`project-001`, `doc-001`), never display names:
  whatever the user's AI keeps beside a document is keyed by its folder, so a
  folder must survive a rename. Display names live in `index.json`.
- **The mirror owns only** `index.json`, `manifest.json` and `pages/*.jpg`.
  It deletes just those, and only for a document the store no longer mirrors;
  a hidden entry (another tool's), a `brief.md` the user added, or
  anything else survives and keeps its folder. Nothing is ever deleted
  recursively.
- **One folder, one library** (as built 2026-11-28, §21). The pass that first
  mirrors into a folder records the library's id in a hidden `.store-id`
  there — but only into a folder that holds no documents yet. A folder that
  already holds documents it never claimed, or whose `.store-id` names another
  library, is left exactly as it is: nothing pruned, written or indexed.
- **The library travels with the phone's backups.** The store lives in
  AsyncStorage, which iOS leaves out of iCloud/iTunes backups unless the app
  says otherwise; `RCTAsyncStorageExcludeFromBackup: false` in `app.json`
  (standalone builds) keeps it in. Without it a restored phone would come
  back with its Files folder and without the library.
- **Where that is on the phone:** the app's Documents folder. A real build
  exposes it in the Files app under "On My iPhone → ChatScan"
  (`UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace` in
  `app.json`); from there the user copies it to a Mac or iCloud Drive. Under
  Expo Go it is the experience's Documents folder inside the app container.
  Writing straight into iCloud Drive (an entitlement) is not built — it needs
  a standalone build to verify.
- **Check a folder** (on the Mac, or on the container's folder during
  development):
  `node apps/mobile/scripts/validate-sync-folder.mjs <folder> [--hash]`. It
  fails on anything that would stop the plugin serving a document, and warns
  on what the plugin merely skips. `--selfcheck` proves it against the
  committed synthetic folder and a corrupted copy, and runs with the mobile
  package's tests.

## 2. Screen inventory

| # | Screen | Purpose |
|---|--------|---------|
| S1 | Onboarding | First-launch cards + first project |
| S2 | Camera (home) | Capture; project + document chips; Finish |
| S3 | Projects gallery | Grid of project cards; + New Project |
| S4 | Document detail | Page grid, flip, rename, share, scan more |
| S5 | Enhancement proof (debug, deep link only) | enhancement statistics |

Stack (React Navigation native stack): Onboarding ⇄ Camera → Projects →
DocumentDetail; Proof kept as debug evidence. Initial route is derived
from the store after hydration: `onboardingDone ? Camera : Onboarding`.

### S1 — Onboarding (first launch only)

Three swipeable cards (horizontal paging), then card 3 collects the first
project name. lightweight: text + one glyph per card, no imagery dependencies.

- Card 1 — glyph ◫, title "Scan anything.", body "Paper, forms, notes.
  Point, tap, done."
- Card 2 — glyph on-device, title "Your documents stay on your phone.",
  body "Nothing is uploaded."
- Card 3 — title "What are you working on?", a text field ("e.g. Thesis
  notes"), and the primary button **[Start scanning →]**. Blank input
  auto-names the project **"Project 1"**.
- Page dots + **Next**/Back affordances; card 3 is reachable by swipe or Next.
- **[Start scanning →]** creates the project, sets it active, creates the
  first draft document ("Document 1 · 0 pages"), sets `onboardingDone`, and
  lands on S2. Not shown again on any later launch (persisted flag).
- Edge cases: keyboard covering card 3 (field scrolls into view; return key
  dismisses); re-launch mid-onboarding (flag not yet set → onboarding shows
  again — nothing was created).

### S2 — Camera as home (the core screen)

Anatomy, top to bottom:

1. **Top bar**
   - *Project chip* — `◫ Thesis notes ▾`. Tap → project bottom sheet
     (§2.a). The chevron signals the sheet.
   - *Document chip* — `Document 3 · 4 pages` (live: draft document name +
     current page count). Not pressable; it is a status.
2. **Framing guide** — a rounded-rectangle viewport, corner ticks + a subtle
   animated edge glow (slow opacity pulse), darkened scrim outside. Tap
    anywhere in the viewport captures (tap-to-capture; auto-capture-on-stability
   was tried and rejected). The camera stays plain: no corners, no dragging,
   no perspective UI; enhancement is automatic at capture.
3. **Bottom zone**
   - Big shutter (72pt ring). Disabled while the camera is not ready or a
     page is processing; brief inset animation on press.
   - *Page pill* — `4 pages` + last-shot thumbnail. Tap → expandable tray
     (§2.b). Hidden at 0 pages (nothing to show yet).
   - **[▣ Finish]** — the one button (§2.c). Disabled at 0 pages with a
     hint line: "Capture a page, then finish your document."
   - Quiet **Library** text button (photo-library import) — the simulator
     path and a legitimate device fallback; runs the same capture path.

States: permission-not-granted (in-place explainer + grant button; copy is
document-language), camera-warming ("Waiting for camera…"), simulator/no
camera (hint pointing at Library import; chips/shutter stay visible),
processing (shutter shows progress; next tap queued off), draft-empty
(Finish disabled + hint).

#### §2.a Project bottom sheet (tap project chip)

Slide-up sheet over the camera (no full navigation away):

- Rows: every project — name + document count; the active one check-marked.
  Tap a row → that project becomes active (a fresh draft document is created
  for it if none exists), sheet dismisses, camera keeps running.
- First row: **＋ New Project** → inline name field inside the sheet; blank
  auto-names "Project N" (continuing the project sequence). Creating a
  project makes it active immediately.
- Scrim tap / swipe-down dismisses. The camera preview is never torn down
  by the sheet.

#### §2.b Page pill → expandable tray (in place)

Tapping the page pill slides up a tray INSIDE the camera screen (the camera
preview stays mounted behind it):

- Grid of captured pages, most recent last, numbered (Page 1…N).
- Tap a page → full-width preview overlay (enhanced); tap again → back.
- Reorder: ‹ › move buttons on each cell (in-place reorder; no drag
  dependency). Delete: ✕ per cell (removes the page from the draft; blobs
  stay content-addressed on disk — garbage collection is out of scope).
- Close: "Done" pill / scrim tap. Page count + pill thumbnail update live.
- Tray actions are enabled only for the draft (the tray exists only in S2).

#### §2.c Finish flow — the one button

Tap **[▣ Finish]** (enabled only at ≥1 page):

1. Button morphs to a green circle with a white checkmark (animated scale +
   color morph) and fires a **success haptic** (`expo-haptics`,
   notification-success — a first-party Expo Go SDK module, not a new
   third-party native module).
2. A transient toast confirms: **"Document 3 saved · 4 pages"**.
3. The store commits the draft (status → finished) and immediately creates
   the next draft for the same project; the document chip **auto-increments
   to "Document 4 · 0 pages"**. Default names count within the project, so a
   new project's first document is "Document 1" (the storage id keeps its own
   global sequence). **As built:** that next, still-empty draft is not a
   document yet — it is neither counted in "N documents" nor listed in the
   gallery or the project sheet until it has a page
   (`countedDocuments` in `src/lib/store.tsx`).
4. The camera NEVER closes. The user keeps shooting the next document,
   back-to-back.

Disabled state (0 pages): reduced opacity + hint text under the button.
The Finish control is only enabled when the tray/sheet is closed.

### S3 — Projects gallery (from the project sheet's "View all projects →"
row, or deep link)

- Grid (2 columns) of rounded project cards: cover collage (up to 4 recent
  page thumbnails), project name, document count ("3 documents").
- **＋ New Project** is always the FIRST tile; tap → inline name field
  (blank → "Project N"); creation activates it and returns to S2.
- Tap a project card → camera with it active (same §2.a semantics).
- Each card ALSO lists its documents as compact rows ("Document 2 · saved ·
  4 pages", drafts as "in progress"); tapping a document row opens S4 for
  that document — the gallery is the browsing surface, the card body stays
  the scan-again affordance.
- Edge cases: project with zero documents shows a placeholder note
  ("No documents yet"); names truncate to one line + ellipsis.

### S4 — Document detail (from a gallery document row, or deep link)

- Header: document display name (+ storage id caption, small, muted) and
  project name.
- Page grid (2 columns) of the document's pages; **tap a page → flip
  enhanced/original**; flipped pages are
  labeled. Long-page preview via the same tap-toggle.
- Actions:
  - **Rename** — inline dialog with text field; blank/whitespace input is
    rejected (keeps the current name). Renaming changes ONLY the display
    name; the storage id (the manifest's `examId`) is untouched.
  - **Scan more pages** — sets this document active as the in-progress
    draft (status → draft) and navigates into S2 with it active. Chip shows
    its name/count; new pages append.
  - **Share** — sends the document as one PDF (as built; §14).
  - **Connect your AI** — opens the Connect your AI screen (§19).
- Manifest validity is shown on the debug screen (§15): the built manifest
  is validated with `CaptureManifest.safeParse`.

### S5 — Enhancement proof (debug; deep link only, unchanged purpose)

The enhancement proof screen (reads a page with a retained original from any
finished document or draft). Not reachable from any user-facing
surface — `chatscan://proof` only.

## 3. Motion

- Framing-guide edge glow: 1.6s opacity pulse loop (subtle, ~0.35→0.9).
- Shutter press: scale 1.0→0.94 on press-in.
- Finish morph: 220ms ease-in-out — white ring button → green disc, ▣→✓
  glyph crossfade, then back after the toast dismisses.
- Toast ("Document N saved · X pages"): slide-down + fade in 200ms,
  auto-dismiss 2.2s.
- Project sheet / page tray: slide-up 250ms (native Modal / Animated).
- Chip updates: no animation beyond text swap (live status, not decor).
- Screen transitions: native stack defaults.

## 4. Copy discipline (normative)

Every user-facing string uses **Project / Document / Page** language:

- "Scan anything. Paper, forms, notes. Point, tap, done."
- "Your documents stay on your phone. Nothing is uploaded."
- "What are you working on?" · "Start scanning →"
- "Document 3 saved · 4 pages" · "Capture a page, then finish your document."
- "＋ New Project" · "Connect your AI"

The app's own copy never names a use case (no "exam", "rubric",
"evaluation", "class", "student", "batch"): what the documents are for is
the user's business. Storage ids (`doc-00N`) never appear as a document's
title.
Permission strings (app.json) are already document-language; unchanged.

## 5. Edge cases

- **Camera permission denied** → in-place explainer on S2 with a grant
  button; Library import still offered (photos permission asked at use).
- **Simulator (no camera device)** → preview stays dark; after the ready
  timeout the hint appears; chips + shutter remain; Library + dev seed
  (§6) drive the journey.
- **Processing failure** → alert with the error; the draft is untouched.
- **0-page Finish** → disabled + hint (no error dialogs).
- **Kill mid-run** → draft pages, active project/document are persisted at
  every mutation; relaunch resumes exactly (§1).
- **Rename to blank** → rejected, keeps the current name.
- **Deleting every page of a draft** → chip returns to "· 0 pages", Finish
  disables; an empty finished document cannot exist (Finish requires ≥1).
- **Multiple projects, one draft each** — switching projects via the sheet
  switches the active draft; each project's pages stay its own.
- **Scan-more on a finished document** → it becomes the active draft again
  (status → draft) and can be re-finished; the manifest is always built
  from current page state.

## 6. Simulator / test path (amendment 2)

- **Camera on the simulator.** The iOS 26 simulator provides a simulated
  camera: the shutter (or a tap on the framing guide) captures a dark,
  timestamped 600×600 test frame. That exercises the real capture path, but
  the frames are no good to look at — for realistic pages use **Library**
  (photo-library import; the simulator's sample photos).
- **Dev seed deep link** — `chatscan://dev/seed` ingests the committed
  SYNTHETIC placeholder pages (assets/synthetic/page-N.png — nothing from a
  real document) into the active draft THROUGH THE REAL CAPTURE PATH (downscale →
  enhance → content address), so seeded pages are indistinguishable from
  camera captures in storage and manifests. `chatscan://dev/seed?n=4`
  controls the page count.
- **Manifest dump deep link** — `chatscan://dev/dump-manifests` writes every
  finished document's manifest to the app documents folder
  (`chatscan-manifests/<examId>.json`) for host-side validation with
  `apps/mobile/scripts/validate-manifest.mjs`.
- **Jumping to a screen:** deep links. Under Expo Go:
  `exp://127.0.0.1:8093/--/<route>` for `''` (camera), `onboarding`,
  `projects`, `document/<id>`, `debug/document/<id>`, `proof`,
  `dev/dump-manifests` (Metro on port 8093).
- **Driving taps: Maestro** (`maestro --udid <udid> test flow.yaml`) — it
  runs an in-simulator test runner, so it sends no mouse events to the Mac
  and needs the Simulator window neither frontmost nor visible. Controls are
  addressable by text and by `testID` (`project-chip`, `shutter`,
  `library-button`, `finish-button`, `page-pill`, `rename-input`,
  `rename-save`, `scan-more`, …); typing goes through the software keyboard.
  Do NOT drive the simulator with CGEvent/mouse tappers: they click whatever
  window is under that point on the Mac.
- **Expo Go's dev-menu button** (the blue gear) is not part of the app. Its
  touch area is about 72 pt, far larger than the icon, and it can swallow
  taps on a control beside it — park it away from controls
  (`xcrun simctl spawn <udid> defaults write host.exp.Exponent
  DevMenuFAB.positionX -float 370` and `…positionY -float 448` puts it on
  the camera's empty right edge) and relaunch Expo Go.
- Screenshots: `xcrun simctl io <udid> screenshot <file>`.

## 7. Storage migration note

Store key bumps `@chatscan/capture-store/v1` → `@chatscan/capture-store/v2`
(projects/documents/draft + active ids). A cheap one-shot migration runs when
only v1 exists: v1's saved documents → finished documents named "Document N"
under a "My Project" project, the v1 open batch → the active
draft, page blobs untouched on disk (already content-addressed; the shape
of StoredPage is unchanged). If migration fails or data is unreadable the
store resets to a fresh install — the app is pre-release and the reset is
acceptable (recorded here as the fallback). Nothing outside the AsyncStorage
key scheme changes; blob paths (`documents/pages/…`) and the manifest shape
are untouched.

---

# Part B — Design system v2

**Status: normative.** Where Part B conflicts with the visual details in §2–§4,
Part B wins. The *flow* (Part A) is unchanged.

## 8. Why v2 exists

The first pass implemented the flow correctly but in scaffold styling:
bordered white cards on gray, default-blue fills, missing-glyph icons, and
engineer-facing material (storage ids, manifest-parse results, raw manifest
JSON) visible on user screens. v2 replaces the visual language:
minimalist, sleek, modern.

## 9. Principles

1. **Content is the interface.** Document page thumbnails are the only imagery.
   No icon tiles, no illustrations built from text glyphs.
2. **No boxes on gray.** Screens are white. Hierarchy comes from type size,
   weight and spacing — never from stacked bordered cards. Hairline
   separators appear only inside lists.
3. **Monochrome.** Ink on white; white on black in the camera. **No blue
   anywhere.** The single semantic color is system green, used only for the
   "document saved" check.
4. **Real icons only.** Ionicons via `@expo/vector-icons` (ships with Expo —
   no new dependency, works in Expo Go). Zero unicode-character icons.
5. **Developer material is invisible.** Storage ids, manifest JSON,
   validity badges and "never shown to the AI" live behind a debug deep link
   (`chatscan://debug/document/:id`). None of it appears on a user screen.
6. **4-pt grid.** 20-pt side margins. Consistent radii.

## 10. Tokens (`src/theme.ts`)

| Token | Value | Use |
|---|---|---|
| `ink` | `#0B0B0C` | primary text; primary button fill |
| `ink2` | `#6E6E73` | secondary text |
| `ink3` | `#A1A1A6` | placeholder / tertiary |
| `surface` | `#FFFFFF` | screen background |
| `surface2` | `#F2F2F7` | subtle fills: inputs, list groups, empty tiles |
| `line` | `#E5E5EA` | hairline edge for white-on-white tiles, list separators |
| `camera` | `#000000` | viewfinder surface |
| `glass` | `rgba(28,28,30,0.72)` | controls over the camera |
| `glassLine` | `rgba(255,255,255,0.28)` | borders over the camera |
| `saved` | `#30B450` | saved-check only |

Type scale (system font — SF Pro; no custom fonts):

| Role | Size / weight | Letter spacing | Line height |
|---|---|---|---|
| largeTitle | 34 / 700 | −0.5 | 41 |
| title | 22 / 700 | −0.3 | 28 |
| headline | 17 / 600 | 0 | 22 |
| body | 17 / 400 | 0 | 22 |
| subhead | 15 / 500 | 0 | 20 |
| footnote | 13 / 400 | 0 | 18 |
| caption | 12 / 500 | 0.1 | 16 |

Shapes: page tile radius 10 · card radius 16 · thumbnail radius 8 ·
button = pill (radius 999), height 52 · round control 44×44 ·
sheet top corners radius 26. Spacing steps: 4 / 8 / 12 / 16 / 20 / 24 / 32.

**Buttons.** Primary = `ink` fill, white 17/600 label, full-width pill.
Secondary = `surface2` fill, `ink` label. Tertiary = plain `ink` 15/600
label. On camera: primary = white fill, `ink` label. Disabled = 30 % opacity
of the enabled style — never a gray fill.

## 11. S1 — Onboarding

White screen, three cards, one component.

- **Illustration block** (cards 1–2), centered in the upper ~55 % of the
  screen: three overlapping page-shaped tiles (150×200, radius 12, white,
  hairline `line` border, soft shadow: `#000` at 10 %, radius 24, y 12, fanned
  −8° / 0° / +8°). Each tile holds five rounded gray "text lines" (height 7,
  radius 3, alternating `surface2` / `#D1D1D6`) — it should read as scanned
  pages, built from Views only. Card 2 adds a 36-pt `ink` circle with a white
  `lock-closed` icon at the stack's lower-right. Card 3 has no illustration.
- **Text block:** title 34/700 `ink`, left-aligned, ≤ 2 lines; subtitle
  17/400 `ink2`.
  - Card 1 — "Scan anything." / "Paper, forms, notes. Point, tap, done."
  - Card 2 — "Stays on your phone." / "Nothing is uploaded."
  - Card 3 — "What are you working on?" / "Every document you scan is
    organised inside a project."
- **Card 3 field:** no box. A 22/600 `ink` text field with a 1-pt `line`
  bottom rule that becomes a 2-pt `ink` rule when focused. Placeholder
  "Project name" in `ink3`. Blank → "Project 1".
- **Bottom:** page dots (6-pt dots, inactive `#D1D1D6`; active = a 20-pt
  `ink` pill) 20 pt above a full-width primary button: "Continue",
  "Continue", "Start scanning".
- Swipe-between-cards is optional; the button is the required path.

## 12. S2 — Camera (home)

Full-bleed `camera` surface (live feed on device). Everything respects the
safe-area insets.

- **Top context row** (inset 16, top = safe area + 8). One height (36), one
  style — `glass` fill, `glassLine` border, pill — so the row reads as one
  element:
  - Left: `folder-open-outline` 15 + project name 15/600 white +
    `chevron-down` 12. Tap → project sheet.
  - Right (only once the tray has pages): live count "4 pages" 15/600 white.
    At 0 pages nothing is shown on the right.
  - The unsaved document's name/number is **not** shown here; it appears in
    the saved toast and the gallery.
- **Framing guide:** horizontally centered, width = screen − 32, 3:4,
  vertically centered in the space between the context row and the tray.
  **Corner brackets only** — four 2.5-pt white lines, 30-pt arms, 10-pt
  corner radius, opacity 0.9. No outer rectangle, no pulsing glow.
- **Hint:** only while the tray is empty — "Fill the frame with the page",
  15/500 white at 70 %, centered 12 pt below the guide, max width 280,
  ≤ 2 lines. When taking a photo fails (the simulator has no camera) it reads
  "No camera here — import from your Library" instead — detected by the
  failure itself, since no simulator flag exists without a new dependency.
  The hint sits in a fixed 44-pt block under the guide, so the guide does not
  move when the hint or the page pill appears.
- **Controls row** (bottom = safe area + 12). Three slots; the shutter is
  exactly horizontally centered; side slots sit 44 pt from the edges:
  - Left: 44-pt `glass` circle with `images-outline` 22 white; label
    "Library" 12/500 white at 85 %, 6 pt below.
  - Center: shutter — 76-pt ring (3-pt white border, transparent fill) around
    a 62-pt white disc; disc scales to 0.88 on press-in.
  - Right: **Finish** — a 44-pt circle: disabled = `glass` with
    `checkmark` 22 white at 40 %; enabled = white disc with `ink`
    `checkmark`. Label "Finish" 12/500 below, 40 % → 100 % white.
- **Page pill** (tray collapsed, pages > 0): 20 pt above the controls row,
  left-aligned at 20 — the last page's thumbnail 44×56 (radius 8, 1.5-pt
    white/60 % border) with a 20-pt `ink` count badge (white 12/600) at its
    lower-right. Tap → tray.
- **Tray (expanded, in place):** a `glass` panel (top corners 26) sliding up
  over the controls, which hide while it is open; horizontal row of 64×84
  thumbnails (radius 8, white/50 % border) each with an index badge, an ×
  remove control, and a ‹ › pair underneath to move the page (no drag in
  v2); a "Done" 15/600 white text button collapses it.
- **Project sheet** (from the project pill): a white sheet from the bottom
  (top corners 26, 8-pt grabber `#D1D1D6`). Title "Projects" 22/700 `ink`.
  Rows 56-pt: project name 17/500 `ink` + "3 documents" 15 `ink2` on the
  right; the active project shows an `ink` `checkmark`; `line` separators
  inset 16. "New Project" with `add` 22, 17/600 `ink`, then "View all
  projects" with a trailing chevron (opens the gallery). Tapping a project
  row makes it active and dismisses the sheet into the camera. "New Project"
  swaps to a second sheet of the same style: underline field, primary
  [Create "…"], tertiary Cancel.
- **Every sheet in the app is one component** (`components/Sheet.tsx`):
  white panel, 26-pt top corners, grabber, 22/700 title, content, optional
  pinned footer. Tapping outside dismisses. **As built:** with the keyboard up
  the panel sits directly on it (the home-indicator inset is dropped while the
  keyboard shows — it was a dead band under the footer). The sheet is an
  overlay inside its own screen, not a native modal: a native modal dismissed
  once comes back with nothing in the accessibility tree on iOS 26 / React
  Native 0.88 — a sheet opened a second time was blank to VoiceOver.
  `accessibilityViewIsModal` keeps VoiceOver out of the screen behind, and
  the 250-ms slide is driven from JavaScript (a native-driven one never
  reached a sheet opening while another closed). A Sheet is therefore always
  the last child of its screen.
- **Status bar:** light text over the black viewfinder; dark on white screens.
- **Text fields** (all four: onboarding card 3, both New Project sheets,
  Rename) set `selectionColor` to `ink`. On iOS that is what colours the caret and the selection (the text
  input's tint); `cursorColor` only names the Android cursor, and setting it
  alone had left the caret a pale blue. Measured on a screenshot: the caret
  pixel column is neutral dark grey.
- **Finish flow:** tap Finish → the Finish disc becomes `saved` green with a
  white check for 700 ms, success haptic, and a single-line `ink` capsule in
  the gap between the guide and the hint fades in for 2 s: green check icon,
  "Document 3 saved" 15/600 white, " · 4 pages" at 70 %. Count pill and page
  pill disappear; the camera never closes; the next capture starts the next
  document.

## 13. S3 — Projects gallery

White screen; the native header is hidden. Top-left back control: a 44-pt
`surface2` circle with `chevron-back` 22 `ink` (inset 12). Large title
"Projects" 34/700 at margin 20; subtitle "3 projects · on this phone" 15
`ink2`.

Grid: 2 columns, 16-pt gap, 20-pt margins.

- **Project card:** a square 2×2 collage (radius 16, `surface2` background,
  2-pt gaps, each cell = a document's first page, `resizeMode="cover"`,
  cell radius 8; empty cells stay `surface2`); below it the name 17/600
  `ink` (10-pt gap) and "3 documents" 13 `ink2`. Tap → make active → camera.
- **New Project tile:** same square footprint and radius, `surface2` fill,
  centered `add` 32 `ink3` + "New Project" 15/600 `ink2`. It is the **last**
  tile in the grid. It opens a "New Project" sheet (underline field, a primary
  [Create "…"] and a tertiary Cancel).
- **Reaching a document.** The card itself is the fast path to scanning, so the
  count line carries a small 28-pt `surface2` chevron button. It opens the
  project's documents in a sheet (§12's sheet style): title = project name,
  "3 documents" underneath, rows 76-pt — a 44×56 first-page thumbnail, the
  document name 17/500, "N pages · Saved | In progress" 13 `ink2`, a trailing
  chevron — most recent first, and a primary [Scan in this project] pinned at
  the bottom. Tapping a row opens the document (§14). A project with no
  documents shows a centered `document-text-outline` glyph over its collage.
  **As built:** an empty card renders the glyph as an ordinary centred child,
  not as an absolutely-positioned overlay — inside an absolute overlay the
  icon font's glyph draws compressed to about a quarter of its width on
  React Native 0.88.
- **Back control:** the 44-pt `surface2` circle at the top-left. With nothing
  to go back to (deep link) it returns to the camera.

## 14. S4 — Document detail

White screen; native header hidden; same back control as S3.

- Large title = document name (34/700 `ink`), 20-pt margins.
- Subtitle line: "Thesis notes · 3 pages" 15 `ink2` — plus " · in progress"
  while the document is the open draft. (Renaming lives in the action list
  below; a second Rename on the title line proved redundant.)
- **Segmented control** (32-pt, `surface2` track, radius 9, white selected
  segment with a light shadow): "Enhanced" | "Original". It applies to the
  whole grid. This replaces "tap a page to flip".
- **Page grid:** 3 columns, 8-pt gap, tiles radius 10, 3:4; each tile has a
  small index badge (bottom-left, `glass` fill, white 11/600). **No pages
  yet** (a draft before its first capture): the subtitle reads "Thesis notes ·
  in progress" with no page count, and one page-shaped `surface2` tile stands
  where the first page will go — `camera-outline` 28 `ink3` over "No pages
  yet" 13/500 `ink2`.
- Under the grid, a full-width primary pill: **"Scan more pages"** (with
  `camera-outline` 20 white) — "Scan pages" while the document has none.
- Then one grouped list (radius 16, `surface2`, no border, rows 54-pt, icon
  20 `ink` + label 17 `ink`, `line` separators inset 54): "Rename"
  (`create-outline`), "Share" (`share-outline`), and "Connect your AI"
  (`sparkles-outline`) with "Coming soon" 15 `ink3` on the right and no
  action.
- **Share** shares the document itself — its enhanced page images (use the
  installed `expo-sharing`'s multi-file form if it has one; otherwise share
  the pages as a single generated PDF; otherwise the first page — in that
  order of preference; report which). Sharing a JSON manifest is not a
  user-facing action. **As built:** the installed `expo-sharing` takes one
  URL, so Share sends one PDF built from the document's enhanced pages
  (`src/lib/pdf.ts` embeds each JPEG as-is, one per page); if that fails, the
  first page image is shared instead.
- **Rename** opens a sheet (§12 sheet style) with the underline name field, a
  primary [Save name] and a tertiary Cancel; a blank name keeps the current
  one.
- **Missing document** (a link to an id that no longer exists): the back
  control where it is on every screen, then centred `document-text-outline` 44
  `ink3`, "This document no longer exists." 15 `ink2`, and a primary [Back to
  camera] that resets the stack to the camera.

## 15. Debug surfaces

`chatscan://debug/document/:id` shows the former developer material for a
document: storage id, manifest validity (via `CaptureManifest.safeParse`),
the manifest JSON, and "Share manifest JSON". `chatscan://proof` and the
`dev/*` deep links are unchanged: native headers, the simpler `base` styles
in `theme.ts` (documented there as theirs) — not Part B screens. None of
these are reachable from user UI.

## 16. Motion

- Shutter disc press-in: 1.0 → 0.88, 120 ms.
- Finish: disc → green check, 700 ms; toast fade/slide-up 200 ms in, 2 s hold.
- Sheet and tray: slide-up 250 ms. Page pill: fade/scale on first page.
- Screen transitions: native stack defaults. Nothing else animates.

## 17. Acceptance for the design pass (visual — judged from screenshots)

Every screen below is captured from a simulator at a known path and
reviewed before merge. Interactions that need a tap (tray, sheets, Finish)
are checked by tapping; states reached by tap alone may be checked through a
temporary, uncommitted edit that opens the screen in that state:

1. Onboarding cards 1, 2 and 3 (card 3 with the field focused).
2. Camera: empty state · with 4 pages (pill visible) · tray expanded ·
   project sheet open · saved toast mid-animation.
3. Projects gallery with ≥ 2 projects and ≥ 3 documents.
4. Document detail, Enhanced and Original, for a 3-page document.
5. Debug document screen.

Checks: no missing-glyph boxes; nothing clipped or overflowing; no blue;
no card-on-gray stacking; no developer strings on user screens; shutter
optically centered; `tsc --noEmit` clean; manifests still valid.

**Verification record (2026-11-27, cover pages).** Cover pages were driven by tap:
marking page 1 on the document screen put `coverPages: [0]` into the manifest
on disk, the validator passed, and the real plugin (`packages/mcp`) then hid
that page by default and served it only with `includeCover: true`; unmarking
took the field away again. The sample flow was replayed from a wiped store on
the final code. Driving it exposed a defect that had been in the app since the
first v2 build and that no screenshot shows: a sheet opened a second time was
blank to the accessibility tree (see §12). It was found by reading
`maestro hierarchy` after a close-and-reopen — a review that stops at
screenshots of reached states cannot see it.

**Verification record (2026-11-27).** The acceptance journey was driven twice
end to end with real taps through Maestro (§6), from a wiped store: onboarding
(three cards, first project named on the keyboard) → two documents captured
back-to-back without leaving the camera (Library import; the shutter was
exercised separately) → gallery → a project's documents → detail → rename on
the keyboard → Scan more pages re-entering the camera with the document
active. Also by tap: Finish toasts, relaunch resuming the open draft, the
tray (reorder, remove, Done), New Project from the camera, Enhanced | Original,
and Share (the system sheet showed "PDF Document · 1.3 MB" with Preview and
Print). 9 of 9 manifests valid; `tsc --noEmit` clean. Screens judged:
every state in the list above, plus the ones no sample data happened to reach
at first — an empty document, a missing document, and a project with no
document. Those three are where the remaining defects were: the missing
document's back control was clipped off the left edge, and the empty card's
placeholder glyph was compressed (see §13).

# Part C — Agent mode (cover pages, Connect your AI)

Agent mode is a use case, not a feature of the camera: the app keeps documents
on the phone and mirrors finished ones into the synced folder (§1.1); the
user's own AI reads that folder through the ChatScan plugin on their Mac.
Two things belong on the phone: marking pages that must not be
shown by default, and telling the user how to connect an agent.

## 18. Cover pages (S4)

A cover page often carries a name or an ID number. The plugin already
refuses to serve a page the manifest marks as a cover unless the caller
explicitly opts in (`coverPages`, an additive manifest field). The app only
needs to mark.

- **Where:** the document screen's action list gains a third row before
  "Connect your AI" — icon `document-lock-outline`, label **"Cover page"**,
  and a quiet meta on the right: "None" (15 `ink3`) while nothing is marked,
  otherwise "Page 1" / "Pages 1, 2" (15 `ink2`). Disabled (ink3 label, no
  press) while the document has no pages.
- **The sheet** (the shared `Sheet`): title "Cover page"; subtitle "Pages with
  names or IDs on them. Your AI skips them unless you say otherwise."; content
  = the document's pages as 64×84 tiles (radius 8, `surface2` behind, index
  badge bottom-left as on the grid), 12-pt gaps, wrapping; an unmarked tile
  has a 2-pt white border and a marked one a 2-pt `ink` border plus a 16-pt
  `ink` disc with a white 10-pt check just inside its top-right corner.
  Tapping a tile marks or unmarks it at once — there is no Save step. Footer:
  one primary [Done], which only closes. The row's meta is 15 `ink3` whether
  it reads "None" or "Pages 1, 2".
- **Data:** the document stores the marked pages' blob hashes
  (`coverPageIds`), not their positions, so reordering keeps the right pages
  marked and a removed page drops out by itself. The mirror and the manifest
  dump add `coverPages: [indices]` to the manifest only when at least one page
  is marked (the folder validator checks the field).
- Edge cases: marking is available for drafts too (the manifest is only
  written once the document is finished); "Scan more pages" on a finished
  document keeps its marks and re-mirrors them on the next Finish.

## 19. Connect your AI (S5)

Reached from the document screen's "Connect your AI" row (no longer "Coming
soon"). White screen, native header hidden, same back control as S3/S4.

- Large title "Connect your AI" (34/700 `ink`).
- Intro, 15/400 `ink2`: "ChatScan keeps your documents on this phone. To have
  an AI read or evaluate them, connect one you already use — through the
  ChatScan plugin on your Mac. It reads the folder ChatScan keeps in Files;
  the app itself uploads nothing."
- **Three steps**, each a row: a 28-pt `surface2` circle with the step number
  (15/600 `ink2`) on the left (top-aligned, 12-pt gap), then a 17/600 `ink`
  title over a 15/400 `ink2` body; 20-pt between rows.
  1. **"Your documents, in Files"** — "Finished documents appear under
     Files → On My iPhone → ChatScan, one folder per document. Copy that
     folder to your Mac, or let iCloud keep it there for you."
  2. **"Add the ChatScan plugin"** — "In Claude Code, Codex or ChatGPT, add
     the ChatScan plugin and point it at the folder. The guide has the exact
     steps for each."
  3. **"Ask"** — "Then just ask — for example: evaluate the lab report against its brief.
     Pages you marked as covers stay hidden unless you say otherwise."
  No literal commands live in the app: they depend on how the plugin is
  published, and the guide is their one source of truth.
- **What leaves your phone** — one `surface2` group (radius 16, padding 16):
  title 17/600 `ink`, body 15/400 `ink2`: "ChatScan never sends your
  documents anywhere. They leave this phone only when you move them — through
  Files, iCloud, or your own AI agent reading that folder. What your agent
  does with them is governed by your account with its provider."
- Footer: a full-width secondary pill **"Open the guide"** (link icon), which
  opens `docs/agent-mode.md` in the repo. (The repository is private today, so
  the link opens only for its owner — it becomes public with the repo.)
- Copy discipline (§4) applies: no exam or evaluation vocabulary beyond the one
  example in step 3, which names a project the user would have typed.

# Part D — Protecting the library

Four defects in how the app treats a saved library were found in review and
fixed together, with five holes in the first fixes caught while verifying
them. The rule that covers all of them: **nothing is ever
written over a library the app has not read, and a folder is never touched by
a library that did not write it.**

## 20. A store that cannot be read (`LoadFailedScreen`)

The store is read once at launch. If that read fails — the storage layer
rejects, or the saved value is not a v2 store (truncated, wrong shape) — the
app used to carry on with the empty start state: the next change overwrote
the saved store, and the first mirror pass pruned every document from the
Files folder (it makes the folder equal to the store, and the store was
empty).

Now a failed read is a state of its own (`loadFailed`): nothing is written —
neither to storage nor to the folder — and the whole app gives way to one
notice: an `alert-circle-outline` glyph (44, `ink3`), title "Couldn't open
your documents" (22/700), body "ChatScan couldn't read your saved documents,
so it has changed nothing. Try again, or close and reopen the app." (17/400,
26 leading, `ink2`), and a full-width primary pill **Try again**. Same
composition as the missing-document state (§14).

**Try again is safe by construction.** After a failed read the storage layer
reports the key as *missing* for the rest of the process (and caches a value
it did read), so a retry can see "no store". A missing store after an earlier
failure in the same session is therefore treated as still-failed, never as a
fresh install — and that check runs before the legacy v1 key is consulted, so
a snapshot left by an old migration is never resurrected over the library
that grew from it. Where a retry cannot succeed, the way out is the one the
body names: close and reopen the app.

## 21. A folder that is not this library's

Losing the saved store — a phone restored from a backup that kept its
Documents folder, or any loss of the app's private storage — used to look
exactly like a fresh install, and a fresh install with a non-empty folder
prunes it. The library now carries a random id (`storeId`), and the first
pass into a folder writes it to the hidden `<root>/.store-id`:

- `.store-id` equals the store's id — this library's folder: mirror and prune
  as before. The developer reset keeps the id, so it still withdraws
  everything it mirrored.
- `.store-id` names another id — not this library's: the pass stops before
  any write and reports it (the caller logs a warning).
- no `.store-id`, and the folder holds a document — never claimed, so never
  claimed now: a new library reuses the same folder names
  (`project-001/doc-001`), and claiming would overwrite those documents.
- no `.store-id`, and no document in the folder — claimed, then mirrored.

A library that cannot mirror still works on the phone; its documents simply
do not reach Files until that folder is moved aside. The plugin ignores
hidden entries, and so does the validator.

(Folders written before this change carry no marker and so count as "never
claimed": on a development install, move the folder aside once and the app
mirrors everything again.)

## 22. Finish waits for processing

A multi-image Library import processes one page at a time. Finish used to
light up as soon as the first page landed, while the rest were still being
processed; tapping it then saved the document short, and the remaining pages
went into the next one. Finish is now enabled only while nothing is being
processed (`busy === null`) — the rule the shutter and Library already follow.

## 23. v1 migration: the counter passes the migrated draft

A v1 store with an unfinished batch gave the migrated draft the id the batch
was going to get (`exam-00N`) but left the counter at N, so finishing it
created a second document under the same id — and a page captured into that
one was dropped (`addPages` found the finished namesake first). The counter
now starts after the migrated draft's id. Migration also removes the v1
snapshot once the library has been built from it; it used to stay forever,
ready to be migrated again. The new library is written to storage first and
explicitly — a library that exists only in memory is never the only copy —
and a failed write is a failed load (§20), never a reason to reset. The
reset-on-failure fallback applies only to a snapshot that cannot be migrated,
and such a snapshot is kept.

**Verification record (2026-11-28).** Each defect was first reproduced on
the simulator; the same steps then ran on the fixed build, with the served
bundle checked for the fix each time. (1) Three photos imported, Finish tapped
while "Processing page…" showed — before the fix it saved a
one-page document and put a later page into the next; fixed: the tap did
nothing, the draft showed 3 pages, one tap saved "Document 3 · 3 pages".
(2) A v1 store with one page in its open batch — before the fix it produced two
`exam-001` documents and dropped the next captured page; fixed: `exam-002`,
page kept, both mirrored. (3) A truncated store value — before the fix the app opened
onboarding and deleted all 5 mirrored documents; fixed: the notice, folder
byte-identical, store not overwritten, Try again still on the notice.
(4) An unreadable store file made readable again — fixed: Try again stays on
the notice, reopening shows the library. (5) The store file removed, then
onboarding, a page and Finish in the blank app — before the fix this emptied the folder;
fixed: byte-identical, both for a folder carrying another library's
`.store-id` and for an unclaimed one. (6) Developer reset — withdraws all 5
documents and keeps `.store-id`. (7) A fresh folder written by the fixed
build — 5 documents, 11 pages, validator clean with hashes. (8) A stale v1
snapshot placed beside an unreadable store: the first version of this change
resurrected the snapshot on Try again and overwrote the store — found by
reviewing the fix itself, then reproduced on the simulator; with
the checks reordered, Try again stays on the notice, the store and the folder
are unchanged, and reopening shows the real library. (9) A v1 store migrates
once: its snapshot is gone afterwards and the next launch reads the migrated
library from v2. (10) A v1 store migrated and the app closed without being
touched: the migrated library is on disk before the snapshot is removed. In
the commit before that order was made explicit the library also survived on
the simulator — the save happened to land first — so (10) did not reproduce
the finding there; with a slower storage write there would have been no v2
store and no v1 snapshot left. (11) A v1 store with the storage folder made
read-only: the app logged the failed write, showed the notice, wrote no v2
store and kept the snapshot; made writable again, the next launch migrated
normally.

Five holes in the first attempts were not visible to the reading that wrote
them. Two were caught by (5) on the simulator: a retry that trusted a missing
store (it opened a blank install), and an ownership test a library passed by
having scanned one page (it then overwrote the old folder). Three were caught
by reviewing the fix itself — (8), (10) and (11) — one per pass; (10) did not
reproduce on the simulator, (8) and (11) did.

# Part E — Document types

Earlier versions named every document id `exam-00N` and described each
document to the user's AI as an exam. ChatScan is a general document app: ids
are neutral, a document can say what it is, and the plugin passes that on.

## 24. Types and ids (as built)

**Ids.** A document created by this version has the id `doc-00N`; the
global sequence that used to produce `exam-00N` continues unchanged (a library
whose last document was `exam-007` continues with `doc-008`). Documents made
before keep their id: the folder in Files is named by it. The manifest field
that carries the id is still named `examId`, so folders written by earlier
versions keep parsing; renaming it would break them. A v1 snapshot that
migrates now gives its open batch a `doc-` id; its finished documents keep
theirs.

**The list.** Six broad kinds, owned by the app — `DOCUMENT_TYPES` in
`types.ts`, labels and captions in `lib/documentTypes.ts`:

| id | Label | Caption |
|---|---|---|
| exam | Exam | Tests, quizzes, midterms, finals |
| essay | Essay | Papers, essays, drafts, theses |
| assignment | Assignment | Homework, problem sets, lab reports |
| notes | Notes | Lectures, reading notes, notebooks |
| form | Form | Applications, surveys, slips |
| paperwork | Paperwork | Letters, receipts, contracts |

"None" is the absence of a type. An "Other" kind was proposed with these and
left out: with "None" available it would only be a second way to say the same
thing.

**Where a type lives.**

- A project has a default (`StoredProject.documentType`): the type its NEW
  documents start with. It is chosen when the project is created — optional —
  and can be changed later in the project's documents sheet.
- A document has its own (`StoredDocument.type`): the project's default when
  it was created, changeable on the document. Changing a project's default
  never touches a document that has pages; the project's still-empty draft —
  its next document — takes the new default.
- In the manifest: the additive `documentType`, present only when there is a
  type, like `coverPages`. An untyped document's manifest is exactly the
  manifest.

**Where the user meets it.** All of it is two pieces, `TypeRow` and
`DocumentTypePicker`:

1. **Onboarding, card 3** (§11) — under the name field's hint, a row
   "Document type … None ›": label 17/400 `ink`; value 17/500 `ink`, or
   17/400 `ink2` for "None"; chevron 16 `ink3`; row 44 high, 12 above it.
2. **New Project** (the camera's sheet and the gallery's) — the same row under
   the hint. Tapping it dismisses the keyboard and swaps the sheet for the
   picker; coming back does not raise the keyboard again.
3. **Document detail** (§14) — a row "Type" (icon `pricetag-outline`, meta =
   the label or "None") between Cover page and Connect your AI.
4. **A project's documents sheet** (§13) — under the document rows, a row
   "Default type" with the label as its meta.

**The picker** is a Sheet titled "Document type", subtitled "New documents in
this project start with it. You can change any document later." (for a
project) or "Tells your AI what it is reading." (for a document). Rows: "None
— Leave it unset", then each type as a 17/500 `ink` label over a 13/400
`ink2` caption; 60 high, a hairline between, a 20-pt `ink` check on the
current one. Tapping a row chooses it AND closes the sheet — there is no Done
button — and the row it was opened from shows the choice. All seven rows fit
on one screen with the keyboard closed, which is why the keyboard is
dismissed first.

**Reading stored values.** A type this app does not know (written by a newer
build) is read as no type rather than crashing a label.

**What the plugin does with it** (`packages/mcp`): `list_documents` and
`get_document_manifest` report `documentType` — the string as written, `null`
when absent; a manifest whose `documentType` is present but not a non-empty
string is rejected like a malformed `coverPages`. The list stays the app's: the
plugin passes the value through, so a new kind needs no plugin change. Its
wording calls it the document's id; the manifest field is named `examId`.

**Verification record (2026-11-29).** On the simulator, by real taps, with the
served bundle checked for the change. (1) New Project from the camera with
type Assignment → "Lab reports"; one page imported; Finish → the document is
`doc-008`, its file `project-003/doc-008/manifest.json` carries
`"examId": "doc-008"` and `"documentType": "assignment"`, and the next draft
has the type too. (2) On the document: Type → Notes puts
`"documentType": "notes"` in the file; Type → None takes the field away.
(3) In the gallery: Default type → Exam; the document with pages kept its own
(none), the empty draft took the default, and the next page scanned became
`doc-009` with `"documentType": "exam"`. (4) First launch: card 3 offers the
row; choosing Notes and starting gives a project with default `notes` and a
first document `doc-001` of that type. (5) The plugin built from this change,
run against a copy of the folder: `doc-009` listed as `documentType: "exam"`,
the five older documents as `null`. (6) The validator passes on the folder
with hashes; the plugin's contract tests cover a typed and an untyped
document. Screens judged: card 3 with the row, the picker, the New Project
sheet before and after choosing, the document's action list, the project's
documents sheet. Not exercised: VoiceOver.
