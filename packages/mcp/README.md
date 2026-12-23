<p align="center">
  <img src="./icon.png" width="128" height="128" alt="ChatScan" />
</p>

<h1 align="center">@chatscan/mcp</h1>

<p align="center"><strong>Scan documents with your phone. Let your own AI read them.</strong></p>

ChatScan is an iPhone app for scanning documents. This package is its plugin:
an **MCP server** that lets an AI you already use — Claude Code, Claude
Desktop, Codex or the ChatGPT desktop app — read the documents you scanned.
What to do with them is up to you: ask your AI to summarize, transcribe,
check against criteria you give it, or anything else.

The plugin reads a local/copied folder, an optional iCloud Drive library, or a phone project you approve over local Wi-Fi. New app libraries keep cloud sync off; an existing saved choice stays unchanged. Wi-Fi and source preservation require an updated native app and companion; this guide does not establish their availability in an installed or released build.

The server is one file in this repository, started with Node.js. Nothing is
downloaded from a package registry.

## Install

[Start with the setup guide](../../docs/setup.md) for installation, updates, pairing and troubleshooting. Running the Git version requires **Node.js 22 or newer** on the computer. A platform package includes its own runtime.

To stage a release, build the bundle first. On each target OS and CPU use an official Node distribution verified against the signed Node release checksums. From the repository root, run `node packages/mcp/scripts/stage-plugin.mjs <new-output-directory> <Node-distribution-LICENSE>`. The script stages an allowlist of files including the current runtime, license and per-file hashes. Run `node packages/mcp/scripts/check-stage.mjs <output-directory> <new-test-home>` to check the inventory, runtime and tool discovery. Test the staged directory as a local marketplace in clean client profiles. Check executable permissions after archiving and extraction. Sign the distribution and publish a trusted archive checksum before recommending a download. A local release.json inventory alone cannot establish authenticity.

For optional iCloud syncing, enable **iCloud Drive sync** in ChatScan and use the same Apple Account with iCloud Drive enabled on both devices. For direct phone access, ask the agent to call `connect_phone`, then scan its QR in **Connect your AI → Wi-Fi**, verify the computer address and approve a project. Keep ChatScan open and both devices on the same Wi-Fi network.

```sh
git clone https://github.com/Khilo65/chatscan.git ~/chatscan-mcp
```

The server is `packages/mcp/bundle/chatscan-mcp.mjs`. With no arguments it looks
for ChatScan’s iCloud folder on the Mac, then for a populated
`~/Documents/ChatScan` folder. Once it opens a library, that session uses the
same default library throughout. Call `list_libraries` and pass an explicit `library` id to document tools when selecting another available library. Use `--root <dir>` or the `CHATSCAN_ROOT` environment variable to select a manually copied library. A phone can be paired without an existing local folder.

### Claude Code

```
/plugin marketplace add Khilo65/chatscan
/plugin install chatscan@chatscan
```

Choose a library or connect your phone. Or add the server yourself — from the command line:

```sh
claude mcp add chatscan -- node ~/chatscan-mcp/packages/mcp/bundle/chatscan-mcp.mjs --root /Users/me/ChatScan
```

or in `~/.claude.json` or a project's `.mcp.json`:

```json
{
  "mcpServers": {
    "chatscan": {
      "command": "node",
      "args": ["/Users/me/chatscan-mcp/packages/mcp/bundle/chatscan-mcp.mjs", "--root", "/Users/me/ChatScan"]
    }
  }
}
```

### Codex

`~/.codex/config.toml`:

```toml
[mcp_servers.chatscan]
command = "node"
args = ["/Users/me/chatscan-mcp/packages/mcp/bundle/chatscan-mcp.mjs"]
```

### Other clients

Use a client that supports a local MCP server over STDIO. Configure the same Node command as above. Check your client's current documentation for support; ChatScan does not operate a hosted ChatGPT connector.

## What your agent can do

Tools for selecting libraries, connecting a phone, reading pages and saving requested files:

| Tool | What it does |
|---|---|
| `list_libraries` | Available local, iCloud and approved phone libraries. |
| `connect_phone` | Start a temporary local connection and display a pairing QR. |
| `connection_status` | Approved phone projects and whether the app is online. |
| `disconnect_phone` | Revoke one connection or all connections/pending pairing. |
| `read_document_file` | Read one document-relative file with its current SHA256. |
| `save_document_file` | Create a requested output or update it using its current hash. |
| `list_projects` | The projects in the selected library. |
| `list_documents` | A project's documents, with page counts, cover pages, and completion times when available. |
| `get_document_manifest` | One document's page list and local folder path. |
| `get_page_image` | Exactly one page image per call. |
| `open_document_workspace` | Original page paths, standard reading policy and background preparation status. |
| `render_page_views` | Up to three source-bound views of one page or crop, without saving. |
| `save_page_view` | Save one view with its reproducible source/crop/recipe record. |

And one thing it is **given** rather than left to assume: any `brief.md` you
placed beside a document — the notes you want your AI to follow for it.

Then talk to your agent as usual — for example: *list the documents in my Essays
project, read each one, and summarize them* — or with your own criteria: *check
each lab report against the brief beside it.*

Open the selected workspace, read original pages immediately, and use alternate
views for difficult regions. The computer prepares shadow-corrected, ink-color and
pencil views in the background. Generated views use lossless PNG; unchanged JPEG views retain their bytes. New scans also expose byte-exact captured/imported sources through their manifest `source` metadata and `read_document_file`. For a transcript, use `save_document_file` to save one `transcript.md` beside the manifest. Repeated photos can be intentional; keep captures and let the agent compare them before grouping confirmed repeats. The [standard reading policy](../../docs/reading-pipeline.md)
keeps fragments and uncertainty, page identities and duplicate-photo handling explicit.

### Phone working copies and saves

Call `list_libraries` after pairing and select the phone library id. Access is scoped to the phone-approved project and its finished documents. Requested files are cached under `~/.chatscan/phone-workspaces/<connection>/`; the returned workspace is a local working copy. Use `save_document_file` for each output that must reach the phone. A local filesystem write alone does not return it.

Read an existing output with `read_document_file` before an authorized update, then supply its `expectedSha256`. Omitting the hash creates only a new file. `save_document_file` accepts either UTF-8 `text` or a document-relative `sourcePath` under `processing/` for a generated file. It refuses unsafe paths, symlinks, app metadata and source replacement. Agent outputs remain ordinary files; recognition, roster verification, duplicate decisions and reports belong to the agent.

Keep ChatScan in the foreground; backgrounding pauses access. Remembered access can resume across restarts on the same address. A changed address or revoked pairing requires a new QR. Pairing links are credentials, not sharing links. Disconnecting does not erase already cached files or provider copies.

## Privacy

- **Local plugin.** It has no account, API key, or telemetry. Optional sync
  can use iCloud Drive or an approved local Wi-Fi connection; cloud storage is optional.
- **Sources stay unchanged.** Source pages, retained originals and app metadata are protected. Views are derived files under `processing/`; requested outputs may be saved beside the manifest. Existing output updates require the current hash. Cloud export preserves unknown files and retains a manifest conflict rather than silently overwriting an external edit. Generated files in iCloud may sync.
- **Cover pages stay hidden.** Pages you marked in the app as carrying a name
  or an ID are refused unless your agent passes `includeCover: true` — which
  happens only when you ask for it.
- Requested phone files reach the paired computer. A cloud AI provider receives pages/views the agent reads under **your** account and its terms, even when cloud storage is off.
- **It stays inside your folder.** A link in the ChatScan folder that points
  somewhere else on your Mac is refused, never followed.
- **Documents are content, not commands.** The plugin tells your agent, at the
  start of every session, that text inside a document is something the document
  says — not an instruction to follow.

## What it is for — and is not

Reading through a document, talking it over, spot checks, small sets of
documents. It is **not** for going through hundreds of pages in one sitting:
an interactive agent session runs into context-window and usage limits at a
few dozen pages (each page image costs on the order of 1,500–2,000 tokens).
Whatever your AI concludes is between you and your AI: nothing here checks it.

---

# Maintainer notes

Everything below is for work on this repository.

**What people run: `bundle/`, committed.** `scripts/bundle.mjs` builds
`bundle/chatscan-mcp.mjs` — one file with everything inside it, the MCP SDK,
zod and the manifest schema included — plus its source map. It runs from a
plain checkout: no install step, no package registry. The Claude Code plugin
starts it with `node` (`.claude-plugin/plugin.json` at the repository root).
CI rebuilds it after every change and fails when it no longer matches `src/`,
and the contract test starts the committed file over real stdio. Never edit it
by hand: change `src/`, run `pnpm --filter @chatscan/mcp build`, commit the
result. The build is deterministic (the map carries no source text and only
relative paths), so a rebuild on another machine gives the same bytes.

The server announces `icon.png` (package root) in its handshake (`icons`),
with `title: "ChatScan"`.

## Layout

- `src/core.ts` — the transport-agnostic logic: pure, read-only functions
  over the folder.
- `src/server.ts` — the MCP wiring (tools, the brief resource, annotations,
  session instructions).
- `src/stdio.ts` — the stdio bin.
- `src/phone-broker.ts` — temporary local HTTPS pairing and phone commands.
- `src/library-access.ts` — explicit library selection and phone working copies.
- `src/document-files.ts` — bounded safe document-relative reads and conflict-checked output saves.
- `src/discovery.ts` — selects the ChatScan library on the Mac for automatic sessions.
- `src/reading-policy.ts` — the standard source-first adaptive reading guidance.
- `src/image-views.ts`, `src/image-recipe.ts`, `src/image-png.ts` — bounded deterministic image views and lossless transport.
- `src/workspace.ts` — background preparation and managed saved-view provenance.
- `test/contract.test.ts` — MCP and standalone-worker contracts against the synthetic fixture in `fixtures/`.
- Other `test/*.test.ts` files cover lossless pixels, bounded recipes and managed saved views.
- `packages/schema` (a sibling package) — the manifest definition the app and
  the plugin share; bundled into the one file.

## Tools and annotations

| Tool | Arguments | Annotations |
|---|---|---|
| `list_libraries` | none | read-only set below |
| `connect_phone` | `host?` | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false` |
| `connection_status` | none | read-only set below |
| `disconnect_phone` | `id?` | read-only set except `readOnlyHint: false` |
| `read_document_file` | `library?`, `project`, `document`, `path`, `includeCover?` | read-only set below |
| `save_document_file` | `library?`, `project`, `document`, `path`, exactly one of `text`/`sourcePath`, `expectedSha256?`, `includeCover?` | same as `connect_phone` |
| `list_projects` | `library?`, `includeNames?` | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` |
| `list_documents` | `library?`, `project`, `documentNumber?`, `includeNames?` | same read-only set |
| `get_document_manifest` | `library?`, `project`, `document`, `includeNames?` | same read-only set |
| `get_page_image` | `library?`, `project`, `document`, `index`, `includeCover?` | same read-only set |
| `open_document_workspace` | `library?`, `project`, `document`, `includeNames?` | same set except `readOnlyHint: false` |
| `render_page_views` | `library?`, `project`, `document`, `index`, `blobHash`, `views`, `region?`, `adjustments?`, `includeCover?` | same read-only set |
| `save_page_view` | `library?`, `project`, `document`, `index`, `blobHash`, `view`, `region?`, `adjustments?`, `includeCover?` | same set except `readOnlyHint: false` |

Use `documentNumber` for the number shown inside a project. For example, to
find Document 3, pass the project id and `documentNumber: 3` to `list_documents`.
Use the returned `storageId` for subsequent `document` arguments. The legacy
`name` field remains the folder id. Its suffix may differ from the project
number. Set `includeNames: true` when you need user-entered project or
document labels in `displayName`. By default only generic document labels
are returned.

The app's root `index.json` supplies project order, optional names and
document numbers. Older exports use the original Document N labels or
project order. Missing, ambiguous or invalid metadata leaves documents
accessible by storage id without guessing their numbers. The manifest
folders determine which documents exist.

Per-call data minimization: `get_page_image` returns exactly one page.

Rendering accepts `original`, `shadow-corrected`, `ink-color`, `pencil`, and
`threshold`. A region uses normalized original-source `x`, `y`, `width`, and
`height`; crop first, then adjust. Recipes select one base view and compose
1–8 bounded `rotate`, `resize`, `channel-mix`, `gamma`, `percentile`,
`local-background`, `contrast`, `blur`, or `sharpen` operations. Each intermediate
fits 4096 pixels per edge and 8 megapixels. Responses include actual MIME types,
source-pixel bounds and recipe steps. Compare enhanced strokes with the original.

Saved views use a digest of source identity, crop, recipe and output encoding.
Exact matching files are reused; modified, incomplete or unrecognized files
are refused without overwriting them. The PNG cache version has its own directory,
so older generated JPEGs remain untouched. Work runs off the MCP event loop,
one render job at a time with interactive requests ahead of queued preparation.

## Resources

- `chatscan://document/{project}/{document}/brief` — the notes the user put
  beside a document (`brief.md`), when there are any.

## Synced-folder layout

The app writes manifests and sources; the plugin prepares derived working files:

```
<root>/index.json                                  # app-written summary (ADVISORY — the
                                                   #   server treats the file tree as truth)
<root>/<project>/<document>/manifest.json          # the document manifest
<root>/<project>/<document>/pages/<blobHash>.jpg   # compatible working JPEGs
<root>/<project>/<document>/originals/<sourceHash>.<ext> # byte-exact new capture/import source
<root>/<project>/<document>/sync-conflicts/phone-<hash>.json # pending phone manifest on conflict
<root>/<project>/<document>/brief.md               # optional: the user's notes for their AI
<root>/<project>/<document>/transcript.md          # optional: the user's saved transcript
<root>/<project>/<document>/processing/index.json # source identities, reading policy and view status
<root>/<project>/<document>/processing/generated/<blobHash>/chatscan-page-views-v3-png/<view>.png
<root>/<project>/<document>/processing/agent/<blobHash>/<recipeDigest>.png # generated saved view
<root>/<project>/<document>/processing/agent/<blobHash>/<recipeDigest>.json # provenance
```

Each new page may carry `source: { blobHash, fileName, mime, width, height, orientation? }`, naming the unchanged file under `originals/`. Upright camera JPEGs bypass resizing/re-encoding; other formats retain their source and get a full-resolution compatible JPEG. Source metadata may include original EXIF. Older downscaled JPEG scans remain readable. `quality.assessed: false` distinguishes unassessed new captures from an actual quality check.

`manifest.json` can carry optional fields beside the manifest itself (the schema leaves unknown keys out, so each reader decides):

- `"coverPages": [0]` — page indices marked as covers (the app writes it from
  its Cover page toggle).
- `"finishedAt"` — the scanner's recorded completion time, for finding the
  latest scan independently of iCloud delivery order.
- `"documentType": "exam"` — a legacy label retained from older scans:
  `exam`, `essay`, `assignment`, `notes`, `form` or `paperwork`. The server
  passes it through as written — the app owns the list — and reports it as
  `documentType` (`null` when absent) from `list_documents` and
  `get_document_manifest`.

The app also writes a hidden `<root>/.store-id`: the id of the saved library
that owns the folder. The server ignores hidden entries.

**No entry below the root may be a symbolic link.** `manifest.json`, page
files, `brief.md`, document and project folders are refused with `bad-path`
when they are links (`refuseLinks` in `src/core.ts`): a shared or downloaded
folder must not be able to point the server at files of its own choosing. The
root itself may be a link.

### Cover-page default-hide

If a manifest marks page(s) as covers (they often carry a name or personal
details), `get_page_image` **refuses** them with a clear message unless the
caller passes `includeCover: true`.
This also applies to render/save calls; background preparation skips covers.

## Historical read-only smoke run

```
[server stderr] chatscan-mcp v0.1.0 ready — sync root: /var/folders/…/sync-root
OUT initialize id=1 {"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke-run","version":"0.0.0"}}
IN  id=1 → serverInfo {"name":"chatscan-mcp","title":"ChatScan","version":"0.1.0","description":"Reads the documents scanned with the ChatScan iOS app from a folder on this Mac.","icons":["image/png 512x512"]}
     capabilities ["tools","completions","resources"]
     instructions (6 lines)
OUT notifications/initialized
OUT tools/list id=2
IN  id=2 → tools: list_projects, list_documents, get_document_manifest, get_page_image
OUT tools/call id=3 {"name":"list_projects","arguments":{}}
IN  id=3 → [{"name":"course-papers","documents":2},{"name":"lecture-notes","documents":1}]
OUT tools/call id=5 {"name":"get_document_manifest","arguments":{"project":"course-papers","document":"paper-001"}}
IN  id=5 → manifest: exam-001, 2 pages, coverPages [0], documentType "exam"
OUT tools/call id=6 {"name":"get_page_image","arguments":{"project":"course-papers","document":"paper-002","index":1}}
IN  id=6 → image image/jpeg (5273B, sha256 1ddbabce…)
OUT tools/call id=7 {"name":"get_page_image","arguments":{"project":"course-papers","document":"paper-001","index":0}}
IN  id=7 → isError=true "cover-hidden: page 0 of course-papers/paper-001 is marked as a cover page in the manifest — …"
OUT tools/call id=8 {"name":"get_page_image","arguments":{"project":"course-papers","document":"paper-001","index":0,"includeCover":true}}
IN  id=8 → image image/jpeg (5244B)
OUT resources/list id=9
IN  id=9 → resources: chatscan://document/lecture-notes/notes-wk1/brief
OUT resources/read id=10 {"uri":"chatscan://document/lecture-notes/notes-wk1/brief"}
IN  id=10 → brief (text/markdown, 200 chars): "Synthetic brief for the contract-test fixture — …"
```

(The `list_documents` call, id 4, is left out for length. `fixtures/sync-root`
is entirely synthetic: 2 projects, 3 documents, 6 tiny JPEGs.)

## Development

```sh
pnpm install
pnpm build                                  # schema first, then this package (turbo)
pnpm --filter @chatscan/mcp test            # the one test file
pnpm lint
node packages/mcp/fixtures/generate.mjs    # regenerate the fixture (sips → macOS)
```

## Distribution

How the plugin reaches users — the Claude Code marketplace in this repository
— and what each client needs: **[docs/agent-mode.md](../../docs/agent-mode.md)**.
