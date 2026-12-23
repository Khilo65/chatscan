import { requireOptionalNativeModule } from 'expo';
import { AppState } from 'react-native';

export interface WifiStatus {
  state: 'disconnected' | 'connecting' | 'connected' | 'paused' | 'retrying' | 'error';
  message: string;
  projectId?: string;
  host?: string;
  projectName?: string;
  remembered?: 'yes' | 'no';
}
const connection = requireOptionalNativeModule<{
  connect(uri: string, project: string, name: string, library: string): Promise<void>;
  status(): Promise<WifiStatus>;
  setActive(active: boolean): void;
  disconnect(): void;
  resume(): void;
  forget(): void;
  copyToClipboard(value: string): Promise<void>;
}>('ChatScanConnection');

export function pairingHost(value: string): string {
  const uri = new URL(value);
  const keys = Array.from(uri.searchParams.keys());
  if (uri.protocol !== 'chatscan:' || uri.hostname !== 'pair' || value.length > 4096 || uri.username || uri.password || uri.port || uri.pathname || uri.hash || keys.length !== 3 || !['endpoint', 'fingerprint', 'token'].every((key) => keys.includes(key))) throw new Error('Scan a ChatScan pairing code.');
  const endpoint = new URL(uri.searchParams.get('endpoint') ?? '');
  const octets = endpoint.hostname.split('.').map(Number);
  const local = octets.length === 4 && octets.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) && (octets[0] === 10 || octets[0] === 127 || octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127 || octets[0] === 192 && octets[1] === 168 || octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31 || octets[0] === 169 && octets[1] === 254);
  if (endpoint.protocol !== 'https:' || !local || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !['', '/'].includes(endpoint.pathname) || !/^[a-f0-9]{64}$/.test(uri.searchParams.get('fingerprint') ?? '') || !/^[A-Za-z0-9_-]{43}$/.test(uri.searchParams.get('token') ?? '')) throw new Error('A secure local pairing address is required.');
  return endpoint.host;
}
export const wifiAvailable = connection !== null;
export async function connectWifi(uri: string, project: string, name: string, library: string): Promise<void> {
  if (!connection) throw new Error('Wi-Fi sharing requires an updated ChatScan build.');
  await connection.connect(uri, project, name, library);
}
export async function wifiStatus(): Promise<WifiStatus> {
  return connection ? connection.status() : { state: 'disconnected', message: 'Wi-Fi sharing requires an updated ChatScan build.' };
}
export function disconnectWifi(): void { connection?.disconnect(); }
export function resumeWifi(): void { connection?.resume(); }
export function forgetWifi(): void { connection?.forget(); }
export async function copyToClipboard(text: string): Promise<void> {
  if (!connection?.copyToClipboard) throw new Error('Copying requires an updated ChatScan build.');
  await connection.copyToClipboard(text);
}
/** Install once at the app root so navigating back to the camera keeps sharing alive. */
export function installWifiLifecycle(): () => void {
  connection?.setActive(AppState.currentState === 'active');
  // A system permission prompt makes the app inactive while the user is still pairing.
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'inactive') connection?.setActive(state === 'active');
  });
  return () => subscription.remove();
}
