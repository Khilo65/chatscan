# Connect ChatScan to your computer

Open this guide on the computer running your agent. You can scan and finish documents while you set up. No iCloud account is required for Wi-Fi.

**Already connected?** Open ChatScan and ask your agent to check `connection_status`. If it sees your project, skip to [Try one scan](#try-one-scan).

## First setup

Paste this into a local session of your coding agent. A link alone cannot install software.

> Set up ChatScan for this local client. Check existing installations first and avoid duplicate servers. Use only the verified Khilo65/chatscan marketplace or release compatible with my computer. Explain changes and ask for any necessary approvals. Preserve custom settings. If a restart is required, tell me exactly how to resume. Check for connection_status, connect_phone, read_document_file and save_document_file. If I’m already connected, show the approved project. Otherwise start phone pairing and show the QR locally. Keep pairing credentials out of chat. Stop after checking connectivity, without reading my scans.

### Installation notes for agents

Use the native client on macOS, Windows or Linux with local tools enabled. Check the user's installed client and command help first. On Windows use a native session to avoid a separate virtual network. Confirm the marketplace source matches [Khilo65/chatscan](https://github.com/Khilo65/chatscan) before updating. If a personal or managed install already exists, update it through that source or ask before switching. Never bypass administrator restrictions.

The Git marketplace and portable 0.4.0 ZIP both require Node.js 22 or newer on the computer. Verify the ZIP checksum against the release record before extracting to a stable, user-owned location. Use the extracted marketplace's absolute path in place of Khilo65/chatscan below. Only a platform-specific package explicitly marked as including Node supplies its own runtime. For Git and portable installs, verify the 0.4.0 or newer manifests, matching bundle and Node.js availability in the client. If unavailable, explain what is missing. Do not run remote shell scripts. If no verified release is available, stop.

## Codex

Use a local Codex session. For a fresh installation with Git and Node available, the CLI commands are:

```sh
codex plugin marketplace add Khilo65/chatscan
codex plugin add chatscan@chatscan
```

For an existing Git marketplace, use `codex plugin marketplace upgrade chatscan` instead of adding the marketplace again. Run `codex plugin add chatscan@chatscan` to install the refreshed version. Check `codex plugin list --marketplace chatscan --json`. Open a new local chat if tools have not refreshed.

## Claude Code

For a fresh installation with Git and Node available:

```sh
claude plugin marketplace add Khilo65/chatscan
claude plugin install chatscan@chatscan
```

For updates, use `claude plugin marketplace update chatscan` followed by `claude plugin update chatscan@chatscan`. Restart Claude Code and check `claude mcp list`. Leave the optional folder blank for phone pairing.

## Other MCP clients

Select a local stdio server. For Git or the portable ZIP, use the absolute path of your installed Node.js 22+ executable. Only for a verified platform package containing Node, set the executable to the absolute path of `packages/mcp/runtime/node` (`node.exe` on Windows). Supply one argument, the absolute path to `packages/mcp/bundle/chatscan-mcp.mjs`. Keep the surrounding package files. Reload the client and check its tool list. Web-only chats cannot start a local server.

## Pair once

1. Connect both devices to the same trusted network. Ask the agent to check `connection_status`, then call `connect_phone` if pairing is needed.
2. Open **Connect your AI** on the iPhone. Scan the computer QR and check the computer and project before approving. Compatible agents under the same computer account share this approval. Only approve a project if all its finished documents can be shared.
3. Keep ChatScan open while the agent works. The computer keeps requested copies. Your chosen AI provider may receive pages you ask it to read, even with iCloud off.

## Try one scan

> Use the paired phone library. Confirm the project and document with me if ambiguous. Read the finished pages in manifest order. Mark unclear text by page and location. Save one transcript.md beside the manifest using save_document_file. If the file exists, ask before replacing it. Read it back from that phone library and verify its contents.

Tap the filename in the document, or open **Files** if several results exist. A desktop working copy alone does not confirm a phone save.

## If something stops

- **No tools after restart** — check the plugin is enabled, the runtime is available, and the client supports local MCP. Check the version before reinstalling.
- **No QR or expired code** — request a fresh connection. Never paste a pairing link into chat.
- **Cannot reach the computer** — allow ChatScan local network access in iPhone Settings. Check both devices are on the same reachable network. Guest Wi-Fi or a VPN may isolate them. Keep firewall protections in place.
- **Returning to a trusted computer** — open ChatScan and the desktop client. Resume sharing if paused. A changed address, expired identity or new project can require another QR. Forget a computer to revoke future phone access. Previously copied files remain.
- **Save interrupted** — reopen ChatScan, reconnect, then check the destination before retrying. Preserve any differing file.

See [manual transfer and iCloud options](agent-mode.md) and [privacy](privacy.md).
