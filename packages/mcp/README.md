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

It reads one folder on your Mac and nothing else. No account, no API key, no
upload by the app.

The server is one file in this repository, started with Node.js. Nothing is
downloaded from a package registry.

## Install

You need **Node.js 22 or newer**, a copy of this repository on your Mac, and
the ChatScan folder. On the phone that folder is **Files → On My iPhone →
ChatScan**; copy it over with iCloud Drive or a cable. The examples below
assume it ended up at `/Users/me/ChatScan`, and the repository at
`~/chatscan-mcp`:

```sh
git clone https://github.com/Khilo65/chatscan.git ~/chatscan-mcp
```

The server is `packages/mcp/bundle/chatscan-mcp.mjs` in that copy, and it
takes the folder as one argument, `--root <dir>` (or the `CHATSCAN_ROOT`
environment variable).

### Claude Code

```
/plugin marketplace add Khilo65/chatscan
/plugin install chatscan@chatscan
```

It asks once for the folder. Or add the server yourself — from the command
line:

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
args = ["/Users/me/chatscan-mcp/packages/mcp/bundle/chatscan-mcp.mjs", "--root", "/Users/me/ChatScan"]
```

### ChatGPT desktop

Settings → Developer → add a **local connector** with the same command.
(A listing in ChatGPT's public directory needs a hosted server, which
ChatScan does not operate.)

## What your agent can do

Four tools, nothing else — all read-only:

| Tool | What it does |
|---|---|
| `list_projects` | The projects in the folder. |
| `list_documents` | A project's documents, with their type, page count and cover pages. |
| `get_document_manifest` | One document's page list. |
| `get_page_image` | Exactly one page image per call. |

And one thing it is **given** rather than left to assume: any `brief.md` you
placed beside a document — the notes you want your AI to follow for it.

Then talk to your agent as usual — for example: *list the documents in my Essays
project, read each one, and summarize them* — or with your own criteria: *check
each lab report against the brief beside it.*

The plugin never writes. If you want a summary or notes kept, tell your agent
where to save them.

## Privacy

- **Local only.** No cloud, no auth, no telemetry, no lifecycle hooks: one
  folder in, tool calls out.
- **Read-only.** The folder is the app's; the plugin has no tool that changes
  anything in it.
- **Cover pages stay hidden.** Pages you marked in the app as carrying a name
  or an ID are refused unless your agent passes `includeCover: true` — which
  happens only when you ask for it.
- A page image leaves your Mac only when your agent reads it — then it goes to
  your AI provider under **your** subscription and its terms.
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
- `src/stdio.ts` — the stdio bin, the only transport-specific file.
- `test/contract.test.ts` — the one test file, against the synthetic fixture
  in `fixtures/`.
- `packages/schema` (a sibling package) — the manifest definition the app and
  the plugin share; bundled into the one file.

## Tools and annotations

| Tool | Arguments | Annotations |
|---|---|---|
| `list_projects` | — | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` |
| `list_documents` | `project` | same read-only set |
| `get_document_manifest` | `project`, `document` | same read-only set |
| `get_page_image` | `project`, `document`, `index`, `includeCover?` | same read-only set |

Per-call data minimization: `get_page_image` returns exactly one page.

## Resources

- `chatscan://document/{project}/{document}/brief` — the notes the user put
  beside a document (`brief.md`), when there are any.

## Synced-folder layout

The app writes this; the plugin reads it:

```
<root>/index.json                                  # app-written summary (ADVISORY — the
                                                   #   server treats the file tree as truth)
<root>/<project>/<document>/manifest.json          # the document manifest
<root>/<project>/<document>/pages/<blobHash>.jpg   # page images (sha256-addressed JPEGs)
<root>/<project>/<document>/brief.md               # optional: the user's notes for their AI
```

`manifest.json` carries two additive fields beside the manifest itself (the
schema leaves unknown keys out, so each reader decides):

- `"coverPages": [0]` — page indices marked as covers (the app writes it from
  its Cover page toggle).
- `"documentType": "exam"` — the kind the user gave the document in the app:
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

## Smoke run (raw stdio against the committed bundle, on a scratch copy of the synthetic fixture)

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
