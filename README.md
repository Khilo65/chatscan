<p align="center">
  <img src="brand/icon.svg" width="112" height="112" alt="ChatScan" />
</p>

<h1 align="center">ChatScan</h1>

<p align="center"><strong>Scan documents with your phone. Let your own AI read them.</strong></p>

ChatScan is an iPhone app for scanning documents, plus a plugin that lets an
compatible AI you already use — such as Codex or Claude — read what you scanned.
The app saves documents on your iPhone and optionally exports finished scans to
your own iCloud Drive. No ChatScan account, document backend or AI API key is
required. What you do with the documents from there is up to you.

## Use it

**Scan.** Point at a page, tap, done. Pages are organized into documents
inside projects, and each finished document becomes a folder under **Files →
On My iPhone → ChatScan**.

**Let your AI read.** Enable **Sync to Mac** in **Connect your AI** and use the same Apple Account with iCloud Drive on your Mac. The companion finds the synced folder automatically. Ask your local AI agent to read the pages in order and save one `transcript.md` beside the document's `manifest.json`.

For installation, manual transfers and compatible MCP clients, see the
[connection guide](./docs/agent-mode.md). Read the [privacy policy](./docs/privacy.md).

## What is here

```
apps/mobile       ChatScan — the iPhone app (Expo): camera, projects, documents, the folder in Files
packages/mcp      The plugin — a local MCP server with managed image views over that folder
                  (source in src/, the one committed file people run in bundle/)
packages/schema   The document manifest: the one definition the app and the plugin share
brand             The ChatScan icon: SVG sources and the script that renders every size
docs              The user guide and the app's design notes
```

## Build it

You need Node.js 22 or newer and pnpm.

```sh
pnpm install
pnpm build        # the schema package, the plugin's one-file bundle, and the app's type check
pnpm test
pnpm lint
```

For the app itself you need Expo (`pnpm --filter @chatscan/mobile start`;
see `docs/design/capture-flow.md` §6 for driving the simulator). The app has
not been published to the App Store.

## Ground rules

- **Never commit real documents.** Everything under `fixtures/` and
  `apps/mobile/scripts/synthetic/` is synthetic and must stay so.
- Never commit secrets (`.env*` is git-ignored).
- Source scans stay unchanged. The plugin writes only derived views and their records under `processing/`.

## Reading pipeline

The standard is source-first adaptive reading: original pages, lossless alternate
views, bounded crop/zoom and contrast tools, and explicit uncertainty. All views
keep their source-page identity; your agent saves one consolidated `transcript.md`.
See [the reading pipeline](./docs/reading-pipeline.md) for behavior and evaluation limits.

## Licence

MIT — see [LICENSE](./LICENSE). Use it for anything, including commercial
products; just keep the notice. © 2026 Cruxible Corp.

Questions or problems: [open an issue](https://github.com/Khilo65/chatscan/issues).
