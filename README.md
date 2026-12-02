<p align="center">
  <img src="brand/icon.svg" width="112" height="112" alt="ChatScan" />
</p>

<h1 align="center">ChatScan</h1>

<p align="center"><strong>Scan documents with your phone. Let your own AI read them.</strong></p>

ChatScan is an iPhone app for scanning documents, plus a plugin that lets an
AI you already use — Claude Code, Claude Desktop, Codex or the ChatGPT desktop
app — read what you scanned. The app keeps everything on the phone and in a
folder in Files: no account, no server, no API key. What you do with the
documents from there is up to you.

## Use it

**Scan.** Point at a page, tap, done. Pages are organized into documents
inside projects, and each finished document becomes a folder under **Files →
On My iPhone → ChatScan**.

**Let your AI read.** Copy that folder to your Mac and connect your AI with
the plugin. In Claude Code:

```
/plugin marketplace add Khilo65/chatscan
/plugin install chatscan@chatscan
```

It asks once for the ChatScan folder on your Mac. For Claude Desktop, Codex
and the ChatGPT desktop app, see the guide:
[docs/agent-mode.md](./docs/agent-mode.md).

## What is here

```
apps/mobile       ChatScan — the iPhone app (Expo): camera, projects, documents, the folder in Files
packages/mcp      The plugin — a local, read-only MCP server over that folder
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
- The plugin reads the folder and never writes to it; the folder is the app's.

## Licence

MIT — see [LICENSE](./LICENSE). Use it for anything, including commercial
products; just keep the notice. © 2026 Cruxible Corp.

Questions or problems: [open an issue](https://github.com/Khilo65/chatscan/issues).
