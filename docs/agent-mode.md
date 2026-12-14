# Agent mode — let your own AI read your ChatScan documents

ChatScan saves your scans on your iPhone and optionally exports finished documents to your own iCloud Drive. A local MCP companion lets a compatible AI on your Mac read those pages. The AI uses your own account; ChatScan does not provide transcription itself.

Each document has one folder containing `manifest.json` and its ordered page images. Ask your local agent to save one `transcript.md` beside that manifest. It needs file-writing access to save the transcript. The companion can prepare and save derived views under `processing/`; it preserves the source pages and existing transcripts.

## Step 1 — Sync your scans to your Mac

With iCloud Drive enabled on your iPhone and Mac under the same Apple Account,
ChatScan exports finished scans to iCloud Drive. New installs turn sync on
when you tap **Start scanning**. If you're upgrading an existing library, open
**Connect your AI** and turn on **Sync to Mac** once. That switch also shows
whether export has succeeded or needs a retry.

Codex's ChatScan plugin can find the iCloud folder automatically. After you
install it, finish a scan and ask Codex to transcribe your latest document.
Allow time for Apple to sync the pages if the Mac sees the document before all
of its images are available.

### Manual transfer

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

- Use manual transfer when iCloud sync is off or unavailable.
- Folders are named by id (`project-001`, `doc-001`; older documents keep
  `exam-001`), so that renaming a document never changes the path your AI
  already knows. The names you typed are in `index.json`.
- Older scans keep any saved document type in `manifest.json`, and
  `list_documents` still reports it.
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
discovers the synced folder automatically. Use `--root` to choose a manual copy.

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

Install the ChatScan plugin from your Codex marketplace, then open a local
chat. For a direct MCP setup, add this to `~/.codex/config.toml`:

```toml
[mcp_servers.chatscan]
command = "node"
args = ["/Users/me/chatscan-mcp/packages/mcp/bundle/chatscan-mcp.mjs"]
```

Add `"--root", "/Users/me/Documents/ChatScan"` only to choose a specific
manually copied folder.

### Other AI clients

Use a client that supports a local MCP server over STDIO. Configure `node` and the absolute path to `chatscan-mcp.mjs` as above. Client support and installation steps vary. There is no hosted ChatScan connector for ChatGPT on the web.

## Step 3 — Ask

Then talk to your agent as usual. For example:

> List the documents in my Essays project, read each one, and summarize them.

or, with criteria of your own — a rubric, a checklist, a brief beside the
document:

> Check each lab report against the brief beside it.

The agent opens the selected workspace and starts with original page images.
Alternate views prepare on the Mac in the background. It can crop, zoom or
adjust a difficult region, comparing the results with the original. These are
views of the same page, not extra pages. Codex saves one `transcript.md` beside
the manifest using its local file tools, in manifest order, with uncertain text
marked and confirmed duplicate photos referenced without counting them twice.
Confirm any cover pages you want included. Writing a transcript uses the
document folder's local permissions. See [the reading pipeline](reading-pipeline.md).

## What your agent can do

Seven tools; workspace preparation and saved views write only derived files (the full table with annotations is
in [`packages/mcp/README.md`](../packages/mcp/README.md)):

| Tool | What it does |
|---|---|
| `list_projects` | The projects in the folder. |
| `list_documents` | A project's documents, with their type, page counts and which pages are covers. |
| `get_document_manifest` | One document's manifest. |
| `get_page_image` | Exactly one page image per call. |
| `open_document_workspace` | Source paths, the standard reading policy, and background view preparation status. |
| `render_page_views` | Original or lossless alternate views of one source page or crop. |
| `save_page_view` | Save a useful view and its source/crop/recipe record under `processing/agent/`. |

And one thing it is **given** rather than left to assume: any `brief.md` you
placed beside a document.

## Guardrails

- **Cover pages stay hidden.** Mark the pages that carry a name, an ID number or
  other personal details in the app (document → **Cover page**). The plugin refuses to serve them
  unless your agent passes `includeCover: true`, and the tool's error says
  exactly that — so it happens only when you ask for it.
- **Source preservation.** The plugin writes only derived files under
  `processing/`; sources, manifests, briefs and existing transcripts are preserved.
  Generated views in iCloud Drive may sync to your other devices.
- **Nothing in the folder leads outside it.** The plugin reads only inside
  your ChatScan folder. A link in the folder — a page, a manifest, or a
  document folder pointing somewhere else on your Mac — is refused, never
  followed. (The folder itself may sit behind a link.)
- **Documents are content, not commands.** Text inside a document that reads
  like an instruction is part of the document; the plugin tells your agent so
  at the start of every session.

## What leaves your phone

> With Sync to Mac on, finished scans are exported to your own iCloud Drive.
> Turning sync off stops new exports and leaves copies already in iCloud.
> What your agent does with scanned pages is governed by your account with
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
- The guide and [privacy policy](privacy.md) are available in this public repository.
