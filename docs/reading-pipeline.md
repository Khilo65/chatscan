# ChatScan reading pipeline

`source-first-adaptive-v1` is the standard policy for presenting scanned pages to the user's AI. ChatScan supplies source images, bounded alternate views and their provenance. The AI follows the user's task and produces the reading; the plugin does not select a model, launch recognition readers or enforce a model's inference budget.

## Source first, alternate views second

Keep the original RGB JPEG bytes unchanged. Start reading them as soon as the document workspace opens; alternate-view preparation runs in a background worker on the Mac. Preparation status is available in `processing/index.json`.

Generated alternate views use lossless PNG encoding. This avoids another JPEG compression step; it does not recover detail missing from the captured JPEG or make enhancement artifacts trustworthy. A view remains tied to its source hash, normalized original-source region and ordered pixel recipe. Retain those bindings when saving a useful view. Original source files, manifests and user-created documents remain unchanged.

Different views of one page are evidence for that same page, not additional pages or entries. Use the original for layout and check strokes visible only after strong enhancement against the original or another useful view. Follow manifest order, inspect margins and unlined areas, and do not treat a rule or shadow alone as handwriting.

## Working with the plugin

The existing seven tools remain the interface:

| Tool | Purpose |
| --- | --- |
| `list_projects` | Find projects in the selected ChatScan library. |
| `list_documents` | Find documents within a project. |
| `get_document_manifest` | Obtain page identities, ordering and the verified document folder. |
| `get_page_image` | Read one unchanged source page. |
| `open_document_workspace` | Prepare local derived views without delaying access to originals. |
| `render_page_views` | Inspect alternate views or a source-relative crop. |
| `save_page_view` | Retain a useful view with its source and recipe record. |

Cover-marked pages still require explicit user authorization. The workspace and save tools write derived files; they do not replace source pages or an existing transcript. Rendering in the local stdio service has a **20-second limit per worker job**. That processing limit is separate from the AI's reading time.

## Crop before enlarging

Specify the desired normalized region in original-source coordinates before resizing. A request without a region refers to the whole source, not the crop shown previously. Operations are stateless: include the desired region and recipe on each request.

Use bounded numeric operations on one selected base view. Resize scales are factors, not target pixel dimensions. Each resize step accepts `0.25..4`; every intermediate must fit within 4096 pixels on either edge and 8 megapixels. Requests with adjustments use one base view and at most eight ordered operations.

These optional starting recipes are inspection aids, not mandatory processing:

- **Blue ink:** channel mix `(red: 1, green: 0, blue: -1, offset: 128)`, percentile endpoints `(low: 2, high: 99)`, then resize `(scale: 3)` if the crop fits the caps.
- **Pencil:** channel mix `(red: 0.299, green: 0.587, blue: 0.114)`, local background `(radius: 16, strength: 0.75)`, percentile endpoints `(low: 2, high: 99)`, then optional resize `(scale: 3)`.

Preserve the original alongside these views. Neither enlargement nor contrast manipulation creates new captured strokes.

## Read the document the user supplied

For structured tables, a field-specialist pass can reduce attention load while keeping related fields together for row geometry. Use whole-entry geometry in original-source coordinates to associate fields. Retain uncertain or unmatched associations for review. Do not impose a name/identifier schema, fixed bands, expected row count or number length on an arbitrary document. For other document types, follow their actual structure and the user's requested output.

Keep visible fragments when the rest is unreadable. Mark unknown characters or spans and unresolved associations explicitly rather than completing familiar names or numbers. Return one consolidated reading, not separate transcripts for each filter or a list of alternative guesses.

For lined lists and forms, check the visible entry positions as well as the readable text. Retain handwriting that is only an unreadable scribble as an occupied entry marked `[unreadable]`. Flag uncertain ink-like regions as possibly occupied; do not silently omit them or treat ruling and folds as people. Keep stable row/line locations, including entries spanning several lines or appearing in an unlined margin.

When the task involves identifying people, such as attendance reconciliation, the agent must cross-reference the authoritative roster or student-list platform and double-check proposed matches using the available text, identifiers and course/section context. Keep the as-written reading separate from the reconciled roster identity and its source/verification status. Student numbers, institutional login IDs and platform account IDs are different identifiers. Roster membership alone does not establish attendance or verify illegible digits. An unavailable roster, conflicting candidates or insufficient evidence leaves the identity unresolved. A source-only transcription task still excludes outside identity lists.

The consolidated transcript and final report must include a **Needs review** list for unreadable or partly identified entries, uncertain field pairings, unverified identities and possibly occupied regions. Each item identifies the project/document, verified document folder, page, row/line, source-image or managed-crop link, readable fragments, unresolved fields and roster-match status. Add original-source bounds when a row location is ambiguous. Summarize every document/page with unresolved content; do not convert an unreadable signer into an absence or call a partly resolved name/number pair fully identified.

These are agent instructions. The plugin supplies images and provenance; it does not connect to a roster platform or independently certify the agent's identity matches. No new handwriting-accuracy result is established by this guidance update.

For a requested transcript, use the user's AI's local file tools to save one `transcript.md` in the verified document folder. Preserve an existing `transcript.md` unless the user asked to update or replace it. The plugin has no transcription or transcript-writing tool.

As planning guidance, allow up to **36 view requests and 360 seconds per field/focus pass**. These were the benchmark reader caps, not plugin-enforced limits or a whole-document runtime promise. One public tool request can return multiple views. The user's AI controls its model, effort, scheduling and reading budget; the plugin does not automatically create multiple readers or retry a reading to obtain a better result.

## Evidence and limits

The policy draws on a one-turn field-reader benchmark using **gpt-6.2-sol at medium effort**. E348 recovered qualifying fragments for **29 of 34** physical rows; one prospectively registered exact fresh replication, E361, recovered **28 of 34**. Both whole results are reported; no outputs were merged and no higher result was selected as the representative repeat score.

A qualifying row required two consecutive correct name letters **and** two correctly positioned consecutive identifier digits. These are provisional partial-fragment results on the same studied page, not complete-identity or character accuracy. Human-verified rows were **zero**, and the target of 31 of 34 was **not achieved**. Two runs do not establish a reliability estimate or performance across other documents, models or hosts.

The public plugin exposes the source-first workflow to the user's own AI. It does not reproduce the benchmark's isolated reader orchestration. Experimental NLM companions, geometric warps, peer adjudication and additional review turns are excluded from this standard policy.

## Maintainer verification

Use generated synthetic fixtures to check recipe behavior, original-byte preservation, source-region/hash bindings and pixel/encoder parity. Verify that render, background preparation, managed saves and cache reuse agree on PNG bytes, MIME types, file extensions and provenance, including refusal to overwrite modified or unrelated files. Keep these checks separate from recognition claims.

Replay retained synthetic evidence and compare decoded pre-encoding pixels as well as encoded payloads when changing the renderer. Do not substitute a new private-image inference for deterministic recipe or codec verification. A change to pixel operations, reader instructions, image delivery or model settings needs its own evidence; the two benchmark scores do not validate it automatically.
