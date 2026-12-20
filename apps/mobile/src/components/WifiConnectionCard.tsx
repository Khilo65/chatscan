import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { PillButton } from './Button';
import { listGroup } from './ListRow';
import { useCaptureStore } from '../lib/store';
import { connectWifi, disconnectWifi, pairingHost, wifiAvailable, wifiStatus, type WifiStatus } from '../lib/wifi';
import { colors, space, text } from '../theme';

export function WifiConnectionCard(): React.JSX.Element {
  const store = useCaptureStore();
  const [status, setStatus] = useState<WifiStatus>({ state: 'disconnected', message: 'Not connected' });
  const [pairing, setPairing] = useState('');
  const [host, setHost] = useState('');
  const [project, setProject] = useState(store.activeProject?.id ?? store.projects[0]?.id ?? '');
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const scanned = useRef(false);
  const [permission, requestPermission] = useCameraPermissions();
  useEffect(() => {
    let live = true;
    const refresh = (): void => { void wifiStatus().then((next) => { if (live) setStatus(next); }).catch(() => undefined); };
    refresh(); const timer = setInterval(refresh, 2000);
    return () => { live = false; clearInterval(timer); };
  }, []);
  function selectCode(value: string): void {
    try { const computer = pairingHost(value.trim()); setScanning(false); setPairing(value.trim()); setHost(computer); }
    catch { Alert.alert('Pairing code needed', 'Ask your desktop agent to connect a phone, then scan its ChatScan QR code.'); }
  }
  async function pair(): Promise<void> {
    const selected = store.projects.find((item) => item.id === project);
    if (!selected) return;
    setBusy(true);
    try {
      await connectWifi(pairing, project, selected.name, store.storeId);
      setPairing(''); setHost(''); setStatus(await wifiStatus());
    } catch { Alert.alert('Could not connect', 'Check that both devices are on the same Wi-Fi network and generate a fresh pairing code.'); }
    finally { setBusy(false); }
  }
  async function scan(): Promise<void> {
    if (permission?.granted || (await requestPermission()).granted) { scanned.current = false; setScanning(true); }
  }
  const sharing = ['connected', 'paused', 'retrying', 'connecting'].includes(status.state) || status.state === 'error' && !!status.projectId;
  return (
    <View style={[listGroup, styles.card]}>
      <Text style={styles.title}>Connect over Wi-Fi</Text>
      <Text style={styles.body}>Keep scans on this iPhone. Pair with your desktop agent on the same Wi-Fi network.</Text>
      <Text style={styles.body} accessibilityLiveRegion="polite">{status.message}</Text>
      {sharing ? (
        <>
          <Text style={styles.body}>Sharing: {store.projects.find((item) => item.id === status.projectId)?.name ?? 'Selected project'}</Text>
          <PillButton label="Disconnect" variant="secondary" onPress={() => { disconnectWifi(); setStatus({ state: 'disconnected', message: 'Disconnected' }); }} />
        </>
      ) : (
        <>
          {scanning && <CameraView style={styles.scanner} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => { if (!scanned.current) { scanned.current = true; selectCode(data); setScanning(false); } }} />}
          {scanning ? <PillButton label="Cancel scan" variant="secondary" onPress={() => setScanning(false)} /> : <PillButton label="Scan computer QR code" variant="secondary" disabled={!wifiAvailable || busy} onPress={() => void scan()} testID="scan-pairing-code" />}
          <TextInput style={styles.input} placeholder="Or paste a ChatScan pairing link" value={pairing} onChangeText={(value) => { setPairing(value); setHost(''); }} autoCapitalize="none" autoCorrect={false} secureTextEntry accessibilityLabel="ChatScan pairing link" />
          {pairing.length > 0 && !host && <PillButton label="Review connection" variant="secondary" onPress={() => selectCode(pairing)} />}
          {host.length > 0 && (
            <>
              <Text style={styles.title}>Computer: {host}</Text>
              <Text style={styles.body}>Choose the project this computer may read and save result files in.</Text>
              {store.projects.map((item) => <Pressable key={item.id} accessibilityRole="radio" accessibilityState={{ checked: item.id === project }} onPress={() => setProject(item.id)} style={styles.choice}><Text style={styles.body}>{item.id === project ? '● ' : '○ '}{item.name}</Text></Pressable>)}
              <PillButton label={busy ? 'Connecting…' : 'Allow selected project'} disabled={busy || !project} onPress={() => void pair()} testID="approve-wifi-project" />
            </>
          )}
        </>
      )}
      <Text style={styles.body}>Keep ChatScan open while the agent works. Only the selected project is shared. Images requested by a cloud AI are sent to that provider. Disconnecting stops new access; files already read may remain on the computer or with the provider.</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  card: { marginTop: space.xl, paddingVertical: space.lg, gap: space.md },
  title: { ...text.headline, color: colors.ink },
  body: { ...text.subhead, fontWeight: '400', color: colors.ink2 },
  input: { ...text.subhead, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: space.md, color: colors.ink },
  scanner: { height: 240, borderRadius: 12, overflow: 'hidden' },
  choice: { paddingVertical: space.sm },
});
