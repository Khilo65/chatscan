export const agents = {
  Codex: 'codex',
  'Claude Code': 'claude-code',
  'Other MCP client': 'other-mcp-clients',
} as const;
export type Agent = keyof typeof agents;

// Public instructions only. Never include a device address, pairing data or scan identifiers.
export function setupMessage(agent: Agent): string {
  const guide = 'https://github.com/Khilo65/chatscan/blob/main/docs/setup.md#' + agents[agent];
  return [
    'Help me connect ChatScan to ' + (agent === 'Other MCP client' ? 'my local MCP client' : agent) + ' on this computer.',
    'Check the installed plugin and its tools first. Require ChatScan 0.4.0 or later for private browser pairing. If needed, verify the official Khilo65/chatscan release and ask before installing or updating. Stop if the release cannot be verified.',
    'If a restart is required, tell me how to resume. Check connection_status. If needed use connect_phone to show the private QR locally. Never send pairing credentials to chat.',
    'Confirm access to the approved project without opening any pages. Leave iCloud settings unchanged.',
    guide,
  ].join('\n');
}

export function transcriptMessage(project: string, document: string): string {
  return 'Use the connected ChatScan phone library, project ID ' + project + ', document ID ' + document +
    '. Confirm the exact document or ask me if unavailable. Read its pages in manifest order. Mark unclear text. ' +
    'Use save_document_file to save one transcript.md beside the scan on my phone. Ask before replacing a file. ' +
    'Read it back from that phone library and verify the saved content.';
}
