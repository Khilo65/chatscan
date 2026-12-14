import { lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { CoreError, listProjects } from './core.js';

async function hasScans(location: string): Promise<boolean> {
  try {
    return (await lstat(location)).isDirectory() && (await listProjects(location)).length > 0;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'root-missing') return false;
    throw error;
  }
}

/** Wait for the first scan, then use one library throughout the MCP session. */
export function discoverRoot(home = homedir(), platform = process.platform): () => Promise<string> {
  const local = join(home, 'Documents', 'ChatScan');
  const cloud = join(home, 'Library', 'Mobile Documents', 'iCloud~app~chatscan~ios', 'Documents', 'ChatScan');
  let selected: string | undefined;

  return async () => {
    if (selected !== undefined) return selected;
    if (platform === 'darwin' && await hasScans(cloud)) return selected ??= cloud;
    if (await hasScans(local)) return selected ??= local;
    if (selected !== undefined) return selected;
    throw new CoreError(
      'root-missing',
      'Waiting for your first ChatScan export. On your iPhone, enable Sync to Mac and finish a document. ' +
        'Use the same Apple Account with iCloud Drive enabled on both devices. ' +
        'For a manually copied library, pass --root or set CHATSCAN_ROOT.',
    );
  };
}
