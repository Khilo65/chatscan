/** Generic policy from the repeat-tested guided reader; no document-specific regions or answers. */
export const READING_POLICY = {
  version: 'source-first-adaptive-v1',
  sourceFirst: true,
  generatedMimeType: 'image/png',
  focusedPass: { imageRequests: 36, seconds: 360, turns: 1 },
  budgetScope: 'Recommended per field/focus reading pass; the client controls its model and reading budget.',
  transcript: 'transcript.md',
} as const;

export const READING_GUIDANCE = [
  'Start with original RGB for page layout, then inspect overlapping source-context and field crops as needed. ' +
    'For dense tables, concentrate on one field at a time but keep whole-entry bounds and related fields together. ' +
    'Associate fields by source geometry; retain unmatched fields and flag ambiguous pairings. Never assume a fixed row count, ' +
    'name, number length or document type. Check the margins and unlined space too.',
  'Transcribe literal visible glyphs in order, preserving word boundaries and unusual spellings. Keep readable fragments ' +
    'even when adjacent text is unclear: use ? for one unknown glyph and [gap] for an unknown-length span, or null if nothing ' +
    'can be preferred. Preserve every apparent occupied entry, including unreadable ones; empty ruling or fold shadows alone ' +
    'are not entries. Do not complete familiar names or numbers or use outside identity lists for a source-only transcript.',
  'All alternate views belong to the same source page. Keep one output entry per physical entry and read pages in manifest ' +
    'order. Identify duplicate photographs from shared visible content, not similar page layout, and reference them without ' +
    'counting their entries again. Save one consolidated transcript.md beside manifest.json using the client file tools.',
  'For each focused field/region pass, use one reading pass with up to 36 image requests and 360 seconds, then finalize the ' +
    'best grounded reading with uncertainty. These are client-side reading guidelines, not server-enforced quotas. ' +
    'Do not keep retrying unchanged inputs or combine guesses from unrelated runs to remove uncertainty.',
].join('\n');

export const PIXEL_GUIDANCE = [
  'Rendering is stateless on the original source. Always specify the desired normalized ORIGINAL-source region before ' +
    'enlarging; omitting region returns the full source, not the previous focus crop. Crop FIRST, then resize. ' +
    'Enlargement cannot create missing strokes. Keep related fields together and use a wider source-context crop when needed.',
  'Use 1..8 ordered adjustments with exactly one base view. Each resize scale is 0.25..4, not a target pixel count. ' +
    'Every intermediate must fit 4096 pixels per edge and 8,000,000 pixels including rotation padding. ' +
    'Base views first fit within 2048 pixels per edge. For a small crop, an 8x enlargement can use resize 4 then resize 2.',
  'local-background radius is an integer 4..64 and strength is 0..1 (0.75, not 75). channel-mix red/green/blue weights ' +
    'are each -2..2, sum to 0..2 and cannot all be zero; offset is -128..128. gamma is 0.2..5; percentile low is 0..20 ' +
    'and high 80..100 in PERCENT units (2 and 99). contrast factor is 0.25..4; blur radius is integer 1..3; ' +
    'sharpen amount is 0..2; rotation is -15..15 degrees.',
  'Optional blue-ink recipe on a small original crop: ' +
    '[{"op":"channel-mix","red":1,"green":0,"blue":-1,"offset":128},{"op":"percentile","low":2,"high":99},{"op":"resize","scale":3}]. ' +
    'Optional pencil recipe: [{"op":"channel-mix","red":0.299,"green":0.587,"blue":0.114},' +
    '{"op":"local-background","radius":16,"strength":0.75},{"op":"percentile","low":2,"high":99},{"op":"resize","scale":3}]. ' +
    'These are optional examples; neither recipe nor enlargement is required. Compare enhanced character strokes against ' +
    'original RGB because filters can amplify artifacts. Never draw, reconstruct or complete text.',
].join('\n');
