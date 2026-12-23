import React, { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { PillButton, TextButton } from './Button';
import { listGroup } from './ListRow';
import { useCaptureStore } from '../lib/store';
import { agents, setupMessage, transcriptMessage, type Agent } from '../lib/agentSetup';
import { copyToClipboard, forgetWifi, resumeWifi, connectWifi, disconnectWifi, pairingHost, wifiAvailable, wifiStatus, type WifiStatus } from '../lib/wifi';
import { colors, space, text } from '../theme';

async function copy(value: string): Promise<void> {
  try { await copyToClipboard(value); Alert.alert('Prompt copied', 'Paste it into your agent on the computer.'); }
  catch { Alert.alert('Could not copy', 'Check that ChatScan is up to date.'); }
}

function Setup(): React.JSX.Element {
  const [agent, setAgent] = useState<Agent>();
  return agent ? (
    <>
      <Text style={styles.title}>Set up {agent}</Text>
      <Text style={styles.body}>Send these instructions to your computer and paste them into your agent. Review installation requests there. No scans or passwords are included.</Text>
      <PillButton label="Share setup link" onPress={() => void Share.share({ message: setupMessage(agent) }).catch(() => Alert.alert('Try copying the prompt instead.'))} />
      <TextButton label="Copy setup prompt" onPress={() => void copy(setupMessage(agent))} />
      <TextButton label="Choose another agent" onPress={() => setAgent(undefined)} />
    </>
  ) : (
    <>
      <Text style={styles.title}>Choose your agent</Text>
      {(Object.keys(agents) as Agent[]).map(name => <PillButton key={name} label={name} variant="secondary" onPress={() => setAgent(name)} />)}
    </>
  );
}

export function WifiConnectionCard({ origin, returnToScan }: {
  origin?: { projectId: string; documentId: string }; returnToScan: () => void;
}): React.JSX.Element {
  const [replace, setReplace] = useState(false);
  const store = useCaptureStore();
  const [status, setStatus] = useState<WifiStatus>({ state: 'disconnected', message: 'Not connected' });
  const [pairing, setPairing] = useState('');
  const [host, setHost] = useState('');
  const [project, setProject] = useState(origin?.projectId ?? store.activeProject?.id ?? store.projects[0]?.id ?? '');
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
      setPairing(''); setHost(''); setReplace(false); setStatus(await wifiStatus());
    } catch {
      setHost(''); setPairing('');
      Alert.alert('Could not connect', 'Check Local Network access and use the same Wi-Fi. Ask your agent for a fresh QR code.', [
        { text: 'Try again', style: 'cancel' }, { text: 'Open Settings', onPress: () => void Linking.openSettings() },
      ]);
    }
    finally { setBusy(false); }
  }
  async function scan(): Promise<void> {
    if (permission?.granted || (await requestPermission()).granted) { scanned.current = false; setScanning(true); }
    else Alert.alert('Allow camera access', 'Enable Camera for ChatScan to scan the code.', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Open Settings', onPress: () => void Linking.openSettings() },
    ]);
  }
  const sharing = status.remembered === 'yes' || !!status.projectId;
  const doc = origin && store.documents.find(d => d.id === origin.documentId && d.projectId === origin.projectId && d.status === 'finished');
  const prompt = doc && status.projectId === doc.projectId ? transcriptMessage(doc.projectId, doc.id) : undefined;
  function forget(): void {
    Alert.alert('Forget this computer?', 'Pair again to restore access. Existing copies on the computer will remain.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Forget', style: 'destructive', onPress: () => { forgetWifi(); setStatus({ state: 'disconnected', message: 'Disconnected' }); } },
    ]);
  }
  return (
    <View style={[listGroup, styles.card]}>
      {sharing && !replace ? (
        <>
          <Text style={styles.title} accessibilityLiveRegion="polite">{status.message}</Text>
          <Text style={styles.body}>{status.host} · {store.projects.find(item => item.id === status.projectId)?.name ?? status.projectName}</Text>
          {status.state === 'connected' && (
            <>
              <Text style={styles.body}>Keep ChatScan open while your agent works. {status.remembered === 'yes' ? 'This computer will reconnect automatically.' : 'This connection lasts for this session.'}</Text>
              {prompt ? (
                <>
                  <PillButton label="Copy transcript prompt" onPress={() => void copy(prompt)} />
                  <TextButton label="Share transcript prompt" onPress={() => void Share.share({ message: prompt }).catch(() => Alert.alert('Try copying the prompt instead.'))} />
                  <TextButton label="Back to scan" onPress={returnToScan} />
                </>
              ) : <Text style={styles.body}>{doc ? 'This scan belongs to another project. Change the shared project to use it.' : 'Open a finished scan to copy its transcript prompt.'}</Text>}
            </>
          )}
          {(status.state === 'retrying' || status.state === 'error') && (
            <>
              <Text style={styles.body}>Open your desktop agent on the same Wi-Fi. Check Local Network permission. If the address changed, pair again.</Text>
              <TextButton label="Open Settings" onPress={() => void Linking.openSettings()} />
            </>
          )}
          {status.state === 'paused'
            ? <PillButton label="Resume sharing" onPress={() => resumeWifi()} />
            : <PillButton label="Pause sharing" variant="secondary" onPress={() => disconnectWifi()} />}
          <TextButton label="Change project or pair again" onPress={() => setReplace(true)} />
          <TextButton label="Forget computer" onPress={forget} />
        </>
      ) : (
        <>
          {!scanning && !host && !replace && <Setup />}
          {!host && <Text style={styles.body}>{replace ? 'Request a fresh QR code. Approval will replace the previous connection.' : 'Already installed? Ask your agent to connect ChatScan over Wi-Fi, then scan the QR code on your computer.'}</Text>}
          {(!wifiAvailable || status.state === 'error') && <Text style={styles.body}>{status.message}</Text>}
          {scanning && <CameraView style={styles.scanner} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={({ data }) => {
            if (!scanned.current) { scanned.current = true; selectCode(data); setScanning(false); }
          }} />}
          {!host && (scanning
            ? <PillButton label="Cancel scan" variant="secondary" onPress={() => setScanning(false)} />
            : <PillButton label="Scan computer QR code" disabled={!wifiAvailable || busy} onPress={() => void scan()} testID="scan-pairing-code" />)}
          {!!host && (
            <>
              <Text style={styles.title}>Trust {host}?</Text>
              <Text style={styles.body}>Compatible agents on this computer can read all finished scans in the selected project and save results. This includes future scans. Sharing resumes automatically when ChatScan is open.</Text>
              {store.projects.map(item => (
                <Pressable key={item.id} accessibilityRole="radio" accessibilityState={{ checked: item.id === project }} disabled={busy} onPress={() => setProject(item.id)} style={styles.choice}>
                  <Text style={styles.body}>{item.id === project ? '● ' : '○ '}{item.name}</Text>
                </Pressable>
              ))}
              {!store.projects.length && <Text style={styles.body}>Create a project or finish a scan first.</Text>}
              <PillButton label={busy ? 'Connecting…' : 'Trust and share project'} disabled={busy || !project} onPress={() => void pair()} testID="approve-wifi-project" />
            </>
          )}
          {(replace || !!host) && <TextButton label="Cancel" disabled={busy} onPress={() => { setReplace(false); setScanning(false); setPairing(''); setHost(''); }} />}
        </>
      )}
      <Text style={styles.body}>A cloud AI may send requested pages to its provider. Pausing or forgetting a computer stops new access. Copies already made can remain.</Text>
    </View>
  );
}
const styles = StyleSheet.create({
  card: { marginTop: space.xl, paddingVertical: space.lg, gap: space.md },
  title: { ...text.headline, color: colors.ink },
  body: { ...text.subhead, fontWeight: '400', color: colors.ink2 },
  scanner: { height: 240, borderRadius: 12, overflow: 'hidden' },
  choice: { paddingVertical: space.sm },
});
