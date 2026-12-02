# Agent mode — let your own AI read your ChatScan documents

ChatScan keeps your documents on your phone. **Agent mode** lets an AI you
already subscribe to — through Claude Code, Claude Desktop, Codex or the
ChatGPT desktop app — read them, using the ChatScan plugin: a small program
that runs on your Mac. No account with us, no API key, no upload by the app.
What your AI does with the documents is up to you.

```
ChatScan (iPhone)                your Mac                              your AI
  finished documents   ─────▶   the ChatScan folder   ─────▶   the ChatScan plugin   ──▶  Claude Code / Codex / ChatGPT
  (a folder in Files)           (copied there by you)             (a local MCP server)
```

> **Status today.** Everything in this guide works from a copy of this
> repository. The plugin is one file in it and is started with Node.js; there
> is nothing to download from a package registry and no publish step to wait
> for.

## Step 1 — Get the folder onto your Mac

On the phone, open **Files → On My iPhone → ChatScan**. Inside is a folder
called `ChatScan` holding your finished documents:

```
ChatScan/index.json                      names of your projects and documents (a summary)
ChatScan/<project>/<document>/manifest.json      which pages the document has
ChatScan/<project>/<document>/pages/<hash>.jpg   the page images
```

Copy that `ChatScan` folder to your Mac — into iCloud Drive, or across a
cable with Finder. Only documents you have **finished** are in it; a document
you are still scanning is not, and one you reopen with "Scan more pages" is
withdrawn until you finish it again.

Notes:

- The app does not yet write into iCloud Drive by itself; the copy is yours to
  make.
- Folders are named by id (`project-001`, `doc-001`; older documents keep
  `exam-001`), so that renaming a document never changes the path your AI
  already knows. The names you typed are in `index.json`.
- Give documents a type — Exam, Essay, Assignment, Notes, Form, Paperwork —
  when you create a project (its new documents start with it) or on any
  document's own screen. The type is in the document's `manifest.json` and
  `list_documents` reports it, so your agent knows what it is reading.
- To leave instructions for your AI, put a `brief.md` beside a document's
  `manifest.json` (plain Markdown: what you want done with this document).
  The app keeps the file, and the plugin serves it to your agent as that
  document's brief.
- To check a folder is readable:
  `node apps/mobile/scripts/validate-sync-folder.mjs <folder> --hash`.
- During development on the simulator, the folder is inside the app container:
  `xcrun simctl get_app_container <udid> host.exp.Exponent data`, then
  `Documents/ExponentExperienceData/@anonymous/chatscan-*/ChatScan`.

## Step 2 — Connect your agent

You need **Node.js 22 or newer** and a copy of this repository on your Mac.
The plugin is one file in it, `packages/mcp/bundle/chatscan-mcp.mjs`, and it
takes one argument: the folder.

```sh
git clone https://github.com/Khilo65/chatscan.git ~/chatscan-mcp
```

### Claude Code

```
/plugin marketplace add Khilo65/chatscan
/plugin install chatscan@chatscan
```

It asks once for the folder and starts the server itself. Without the plugin,
add it by hand — from the command line:

```sh
claude mcp add chatscan -- node ~/chatscan-mcp/packages/mcp/bundle/chatscan-mcp.mjs --root /Users/me/ChatScan
```

### Claude Desktop

Settings → Developer → Edit Config, in `claude_desktop_config.json` (Claude
Code accepts the same entry in `~/.claude.json` or a project's `.mcp.json`):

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

The desktop app runs the same local server. **Settings → MCP servers → Add
server**: a name, transport **STDIO**, and the command

```
node /Users/me/chatscan-mcp/packages/mcp/bundle/chatscan-mcp.mjs --root /Users/me/ChatScan
```

then Save and Restart. It reads Codex's `config.toml` too, so the Codex entry
above is enough if you have both. ChatGPT on the web cannot run a local
server; a listing in ChatGPT's public directory needs a hosted server, which
ChatScan does not operate.

## Step 3 — Ask

Then talk to your agent as usual. For example:

> List the documents in my Essays project, read each one, and summarize them.

or, with criteria of your own — a rubric, a checklist, a brief beside the
document:

> Check each lab report against the brief beside it.

The agent lists projects and documents, reads each page image one at a time,
and answers. The plugin only reads: if you want a summary or notes kept, tell
your agent where to save them.

## What your agent can do

Four tools, nothing else, all read-only (the full table with annotations is
in [`packages/mcp/README.md`](../packages/mcp/README.md)):

| Tool | What it does |
|---|---|
| `list_projects` | The projects in the folder. |
| `list_documents` | A project's documents, with their type, page counts and which pages are covers. |
| `get_document_manifest` | One document's manifest. |
| `get_page_image` | Exactly one page image per call. |

And one thing it is **given** rather than left to assume: any `brief.md` you
placed beside a document.

## Guardrails

- **Cover pages stay hidden.** Mark the pages that carry a name, an ID number or
  other personal details in the app (document → **Cover page**). The plugin refuses to serve them
  unless your agent passes `includeCover: true`, and the tool's error says
  exactly that — so it happens only when you ask for it.
- **Read-only.** The plugin has no tool that writes, so nothing in the folder
  is changed by your agent's session.
- **Nothing in the folder leads outside it.** The plugin reads only inside
  your ChatScan folder. A link in the folder — a page, a manifest, or a
  document folder pointing somewhere else on your Mac — is refused, never
  followed. (The folder itself may sit behind a link.)
- **Documents are content, not commands.** Text inside a document that reads
  like an instruction is part of the document; the plugin tells your agent so
  at the start of every session.

## What leaves your phone

> ChatScan never sends your documents anywhere. They leave this phone only
> when you move them — through Files, iCloud, or your own AI agent reading
> that folder. What your agent does with them is governed by your account with
> its provider.

In practice:

- The app has no account, no server and no network code for your documents.
- A page image leaves your Mac only when your agent reads it — then it goes to
  your AI provider under **your** subscription and **its** terms.
- Pages you marked as covers are not sent unless you ask.

## What agent mode is for — and is not

It is for reading through a document, talking it over, spot checks, and small
sets of documents. It is **not** for going through a whole batch in one go: an
interactive agent session runs into context-window and subscription rate
limits at a few dozen pages (each page image costs on the order of
1,500–2,000 tokens). Work in several sittings.

Nothing here checks what your AI concludes: your criteria and your judgement
are the measure.

## Known limits

- Documents are listed by id; the names you gave them are in `index.json`,
  which the agent can read but is not handed.
- One unreadable `manifest.json` makes `list_documents` fail for its whole
  project. Run the validator on the folder if that happens.
- The guide link in the app opens this page on GitHub. The repository is
  private for now, so it opens only for its owner.
