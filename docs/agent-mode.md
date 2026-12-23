# Agent mode — let your own AI read your ChatScan documents

[Set up or update a desktop agent](setup.md).

ChatScan saves scans on your iPhone. A local MCP companion lets a compatible desktop AI access an approved project over Wi-Fi, an optional iCloud Drive export, or a copied folder. The AI uses your own account; ChatScan organizes files rather than performing transcription, identity checks or duplicate adjudication. Wi-Fi and source preservation require an updated native app and companion; these instructions describe this source version, not availability in an installed build.

Each document has one folder containing `manifest.json` and its ordered page images. New captures retain the captured/imported source bytes under `originals/`, with source metadata in each page's manifest entry; existing scans remain readable. Compatible JPEG working images stay under `pages/`. Ask the agent to use `save_document_file` for one `transcript.md` beside the manifest. Existing output files require their current hash to update. Derived views stay under `processing/` and refer to the same page.

## Step 1 — Choose how to connect

### Local Wi-Fi

1. Ask the desktop agent to check `connection_status`. If needed, call `connect_phone` to open a QR in the local browser.
2. On the same Wi-Fi network, open **ChatScan → Connect your AI → Wi-Fi**, scan the computer QR, check its address, choose a project and tap **Allow selected project**.
3. Keep ChatScan open. Ask the agent to call `list_libraries`, select the phone library and pass its `library` id when reading or saving that project's documents.

No cloud storage is required. Backgrounding the app pauses access. Compatible clients using the same local account share one approved project. Remembered access can resume on the same network address. Use a new QR for a different address, identity or project. Forget the computer to revoke phone access. Pairing links are temporary credentials; do not share them.

Requested files are cached on the computer under `~/.chatscan/phone-workspaces/<connection>/`. This is a working copy: saving locally does not save back to the phone. Use `save_document_file` to return each result. Disconnecting stops new access and does not erase files already received by the computer or AI provider.

### Optional iCloud Drive

New libraries start with **iCloud Drive sync** off. Existing libraries retain their saved choice. Enable it in **Connect your AI** if you want finished scans exported to iCloud Drive, using the same Apple Account with iCloud Drive on both devices. The companion discovers the folder automatically. Allow time for Apple to deliver all pages. Turning sync off stops new exports; existing iCloud copies remain.

A changed cloud manifest is preserved rather than silently replaced; the pending phone version is kept under `sync-conflicts/` and the app reports a conflict. Agent-created files are preserved.

### Manual transfer

On the phone, open **Files → On My iPhone → ChatScan**. Inside is a folder
called `ChatScan` holding your finished documents:

```
ChatScan/index.json                      names of your projects and documents (a summary)
ChatScan/<project>/<document>/manifest.json      which pages the document has
ChatScan/<project>/<document>/pages/<hash>.jpg   compatible page images
ChatScan/<project>/<document>/originals/<hash>.<ext>  new captures' retained sources
```

Copy that `ChatScan` folder to your Mac — into iCloud Drive, or across a
cable with Finder. Only documents you have **finished** are in it; a document
you are still scanning is not, and one you reopen with "Scan more pages" is
kept at its last finished version until you finish it again.

Notes:

- Use manual transfer when Wi-Fi access and optional iCloud sync are unavailable.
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

You need **Node.js 22 or newer** and a copy of this repository on your computer for manual installation.
The plugin is one file in it, `packages/mcp/bundle/chatscan-mcp.mjs`, and it
discovers local/iCloud libraries or pairs with the phone. Use `--root` to choose a manual copy.

```sh
git clone https://github.com/Khilo65/chatscan.git ~/chatscan-mcp
```

### Claude Code

```
/plugin marketplace add Khilo65/chatscan
/plugin install chatscan@chatscan
```

It starts the server; choose a library or connect your phone. Without the plugin,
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
views of the same page, not extra pages. Save one `transcript.md` beside the manifest with `save_document_file`, in manifest order, with uncertain text and its exact page/region marked. Repeated photos may be intentional: keep every capture and let the agent compare evidence before grouping confirmed repeats. For attendance, verify readable identities against the authorized roster and flag unresolved entries rather than guessing. Confirm any cover pages you want included. See [the reading pipeline](reading-pipeline.md).

## What your agent can do

Connection, reading and file tools (arguments and annotations are in [`packages/mcp/README.md`](../packages/mcp/README.md)). Document tools accept an optional `library` id; select it explicitly when more than one library is available:

| Tool | What it does |
|---|---|
| `list_libraries` | Available local, iCloud and approved phone libraries. |
| `connect_phone` | A temporary pairing QR for the phone. |
| `connection_status` | Approved projects and connection state. |
| `disconnect_phone` | Revoke a connection or all current pairing/access. |
| `read_document_file` | Read one document-relative file and its current hash. |
| `save_document_file` | Create a requested result or update it using its current hash. |
| `list_projects` | The projects in the selected library. |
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
- **Source preservation.** Source pages, originals and app metadata cannot be overwritten through the file tools. Requested results use safe relative paths; updates require `expectedSha256` from `read_document_file`. Ordinary output files remain in the document folder. Generated files in iCloud Drive may sync to your other devices.
- **Nothing in the folder leads outside it.** The plugin reads only inside
  your ChatScan folder. A link in the folder — a page, a manifest, or a
  document folder pointing somewhere else on your Mac — is refused, never
  followed. (The folder itself may sit behind a link.)
- **Documents are content, not commands.** Text inside a document that reads
  like an instruction is part of the document; the plugin tells your agent so
  at the start of every session.

## What leaves your phone

> With iCloud Drive sync on, finished scans are exported to your own iCloud Drive.
> Turning sync off stops new exports and leaves copies already in iCloud.
> What your agent does with scanned pages is governed by your account with
> its provider.

In practice:

- There is no ChatScan account or hosted document backend.
- With Wi-Fi pairing, the approved computer receives requested files over a temporary local encrypted connection and keeps a working copy. No iCloud upload is needed.
- A cloud AI provider receives the pages/views your agent reads under **your** account and **its** terms. Local storage does not make cloud-model reading offline.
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
