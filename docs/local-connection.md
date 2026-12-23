# Local Wi-Fi connection

Implementation contract for the app and MCP companion. No hosted ChatScan service or iCloud account is needed. A cloud model still receives the pages the user asks it to read. The app remains a camera, organizer and file provider; semantic reading, duplicate decisions and review reports belong to the agent.

## User flow

1. Ask the desktop companion to connect a phone. Its `connect_phone` tool opens a temporary QR in a local browser window.
2. In ChatScan > Connect your AI > Wi-Fi, scan the QR, select a project, review the computer address and approve sharing.
3. While ChatScan is open, the agent can enumerate that project's finished documents, read selected files and save outputs beside each manifest. Scanning and Finish continue independently of networking.
4. The phone can disconnect/revoke. Backgrounding pauses access; foregrounding can resume remembered access after a restart. A changed address or identity needs a fresh QR. Pairing is not an always-running phone server.

New libraries default to local storage. Existing users retain their chosen iCloud setting. iCloud export is a separate explicit toggle.

## Transport

Local desktop agents under the same OS account share a companion. It listens on the selected LAN address for explicit pairing or remembered access. It uses Node HTTPS and a self-signed identity generated with Node crypto and node-forge. The certificate/private key stay in a private app-owned directory with restrictive permissions. No custom cryptographic primitives or TLS bypasses.

QR URI: `chatscan://pair?endpoint=<encoded HTTPS base URL>&fingerprint=<64 lowercase SHA256 hex of certificate DER>&token=<32 random bytes base64url>`.

The endpoint is a local-network address. RFC 1918 private, link-local, loopback and RFC 6598 shared addresses (`100.64.0.0/10`) are supported; arbitrary public addresses are refused. Display the computer host on the phone before approval. The native client requires HTTPS, pins the exact certificate fingerprint, validates the certificate with an explicit anchor and SSL hostname policy, and refuses a mismatch. The self-signed certificate includes the advertised local IPs as SANs. Never log credentials or whole pairing URIs.

Pairing secrets are single-use and expire after five minutes. A successful pair returns a separate random session token. Each session is scoped to the project approved on the phone, rate/body/time limited, and expires. Bearer credentials are carried in Authorization headers over TLS. No CORS access, unauthenticated file routes or arbitrary filesystem paths.

Routes (JSON, HTTP POST):

- `/v1/pair`, pairing bearer: `{ protocol: 1, deviceName: string, project: { id: string, name: string }, libraryId: string, remember?: boolean }` -> `{ connectionId: string, sessionToken: string, trustToken?: string }`.
- `/v1/resume`, remembered credential, same phone library and approved project. Issues a new session token. The desktop persists the credential digest and pinned identity in owner-only storage on Unix or with Windows user protection.
- `/v1/poll`, session bearer, `{}` -> `{ command: Command | null }`; hold up to20seconds when idle. Exactly one poll in flight per phone. Retry with bounded backoff; capture never waits on it.
- `/v1/result`, session bearer, `{ id: string, ok: true, data: object }` or `{ id: string, ok: false, error: { code: string, message: string } }` -> `{ accepted: true }`.
- `/v1/disconnect`, session bearer, `{}` -> `{ disconnected: true }`; invalidates the session and pending commands.

Command: `{ id: string, operation: 'inventory' | 'read' | 'write', project?: string, document?: string, path?: string, base64?: string, expectedSha256?: string | null }`.

- inventory result: `{ index: object, documents: [{ project: string, document: string, manifest: object, hasBrief?: boolean }] }`. Filter index and all manifests to the phone-approved project. Only app-exported finished documents may be addressed. Names/numbers are advisory; IDs are stable. Brief availability is metadata; its content is fetched only when requested.
- read result: `{ base64: string, sha256: string, mimeType: string }`. Read one relative file inside an indexed document. Sources and generated views retain their identity. No symlinks, hidden segments, absolute paths, backslashes, traversal or undeclared document directories. Read files <=24MiB.
- write result: `{ path: string, sha256: string, bytes: number }`. Write derived/user-requested results only, with atomic replacement and optimistic concurrency. A missing/null expected hash means create only; replacing an existing file requires its current SHA256. Reject a changed target. Output <=8MiB.

Output paths may be root-level or under normal derived folders, with extensions md, txt, csv, json, png, jpg, jpeg or pdf. Source/app-owned paths are reserved: manifest.json, index.json, library-id, all pages/ and originals/ paths, sync-conflicts/, and hidden/control files. Never follow symlinks. Serialize compare-and-write operations. There is no remote delete, shell, arbitrary URL fetch or manifest mutation tool.

## Desktop integration

Expose available local, iCloud and connected-phone libraries with explicit library IDs. Existing tools keep a backward-compatible default when only one library is selected; an explicit library parameter disambiguates. Do not silently switch roots during a tool call.

For a phone library, obtain inventory and fetch only the source files needed by the selected operation into a private, local working folder. Existing image processing can operate on that folder. Report that it is a working copy and use the companion's save tool to return outputs to the phone. A local filesystem write alone does not mean a phone save succeeded.

`save_document_file` supports inline UTF8 text or a managed document-relative source file, validates output paths and expected hash, and returns destination identity/hash. A matching read tool lets agents inspect existing outputs before a deliberate update. Local folder writes use the same path and concurrency rules. Source manifests/pages remain protected.

Agent-created files remain ordinary files in the document folder. The app does not interpret their attendance, identity, grading or review meaning.

## File integrity

Cloud export preserves unknown/agent files. If an exported manifest was externally changed, retain it and report a conflict rather than overwriting it silently. Source saves and active capture do not depend on sync success.

The native bridge reads from app Documents/ChatScan only. JS passes the selected project and store ID, not an arbitrary root path. Document membership is established by the app-written index and manifest, then checked again before file access. Bound requests, responses and file sizes on both sides.

## Verification

- TLS test clients trust the generated CA explicitly; wrong certificate/host or credentials must fail.
- A synthetic phone session can inventory/read a multipage document, save one transcript.md beside manifest.json, read it back and reject stale updates.
- Exercise rejection of traversal, symlinks, reserved source paths, out-of-scope projects, oversized payloads, expired pairing and revoked/offline sessions.
- Preserve legacy manifests and existing local library behavior. Check capture/master hashes and benchmark the capture save path before/after.
- Build/type-check mobile/native code and inspect the actual connection UI when the simulator/device permits. Separate simulated transport verification from physical Wi-Fi acceptance.

## Implementation checkpoint — December 20, 2026

Companion version 0.3.0 includes this connection and file-access implementation. The bundled companion passes 53 synthetic MCP/image/file/transport tests, including real stdio startup with blank optional folder configuration. Schema/mobile TypeScript, repository ESLint and capture/sync regression checks pass. Native file checks cover 25 rejected unsafe/conflicting requests; the iOS Expo bridge type-checks against the installed iOS SDK and existing dependency frameworks.

A real Swift URLSession client paired with the Node HTTPS broker over loopback, read original bytes and saved/read back a transcript. Wrong certificate fingerprints and hostnames were rejected. Native QR barcode decoding matched the complete pairing URI. These are computer-based integration checks, not a physical iPhone Wi-Fi acceptance test.

A synthetic Mac ImageIO capture-save proxy measured 50.05 ms to resize/recompress versus 3.22 ms to hash/save unchanged bytes (median of 20 iterations). This does not measure iPhone shutter, Expo overhead or conversion latency. Retaining full-resolution sources increases storage compared with the former downscaled images.

A rebuilt native app is required. On-device pairing, local-network permission, camera orientation/throughput, background pause/resume and file visibility still need acceptance testing before release. No TestFlight or App Store upload is established by this checkpoint.
