<p align="center">
  <img src="brand/icon.svg" width="112" height="112" alt="ChatScan" />
</p>

<h1 align="center">ChatScan</h1>

<p align="center"><strong>Scan documents with your phone. Let your own AI read them.</strong></p>

ChatScan is an iPhone app for scanning documents, plus a plugin that lets a
compatible AI you already use — such as Codex or Claude — read what you scanned.
The app saves documents on your iPhone and optionally exports finished scans to
your own iCloud Drive. No ChatScan account, document backend or AI API key is
required. What you do with the documents from there is up to you.

## Use it

**Scan.** Point at a page, tap, done. Pages are organized into documents
inside projects, and each finished document becomes a folder under **Files →
On My iPhone → ChatScan**.

**[Set up your coding agent](docs/setup.md).** Choose Codex, Claude Code or another local MCP client. To install directly in Claude Code with a compatible release and Node.js 22+, use `/plugin install chatscan --marketplace Khilo65/chatscan`.

**Let your AI read.** Ask your desktop agent to connect your phone, then scan its QR in **Connect your AI → Wi-Fi** and approve a project. Keep ChatScan open while the agent works. Cloud storage is optional; you can instead enable **iCloud Drive sync** for iCloud Drive or use a copied folder. Ask the agent to read the pages in order and use `save_document_file` to save one `transcript.md` beside `manifest.json`, including returning it to the phone over Wi-Fi.

New libraries keep cloud sync off. New captures retain their original bytes and detail; alternate views keep the same page identity. Recognition, cross-checking and decisions about intentional repeat photos belong to the agent.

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
see `docs/design/capture-flow.md` §6 for driving the simulator). The Wi-Fi connection and source-preservation changes require a rebuilt native app and updated companion; this source tree does not establish availability in an installed or released build.

## Ground rules

- **Never commit real documents.** Everything under `fixtures/` and
  `apps/mobile/scripts/synthetic/` is synthetic and must stay so.
- Never commit secrets (`.env*` is git-ignored).
- Source scans stay unchanged. The plugin can save requested outputs beside a manifest and derived views under `processing/`; replacing an existing output requires its current hash.

## Reading pipeline

The standard is source-first adaptive reading: original pages, lossless alternate
views, bounded crop/zoom and contrast tools, and explicit uncertainty. All views
keep their source-page identity; your agent saves one consolidated `transcript.md`.
See [the reading pipeline](./docs/reading-pipeline.md) for behavior and evaluation limits.

## Licence

MIT — see [LICENSE](./LICENSE). Use it for anything, including commercial
products; just keep the notice. © 2026 Cruxible Corp.

Questions or problems: [open an issue](https://github.com/Khilo65/chatscan/issues).
