/**
 * Connect your AI (docs/design/capture-flow.md §19): the one screen
 * that explains agent mode. The app keeps documents on this phone and mirrors
 * finished ones into the synced folder; the user's own AI reads that
 * folder through the ChatScan plugin on their Mac. This screen controls
 * iCloud export and reports its status.
 *
 * The install commands live in the guide alone (docs/agent-mode.md): they
 * depend on how the plugin is published, and a copy in the app would go stale.
 */
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BackButton, PillButton } from '../components/Button';
import { WifiConnectionCard } from '../components/WifiConnectionCard';
import { listGroup } from '../components/ListRow';
import { useCaptureStore } from '../lib/store';
import type { ICloudSyncStatus } from '../lib/sync';
import { colors, margin, round, space, text } from '../theme';
import type { RootStackParamList } from '../App';

type Props = NativeStackScreenProps<RootStackParamList, 'ConnectAi'>;

const GUIDE_URL = 'https://github.com/Khilo65/chatscan/blob/main/docs/agent-mode.md';
const PRIVACY_URL = 'https://github.com/Khilo65/chatscan/blob/main/docs/privacy.md';

const STEPS = [
  {
    title: 'Finish a scan',
    body: 'ChatScan saves it on this iPhone and, when sync is on, exports it to iCloud Drive.',
  },
  {
    title: 'Add the ChatScan plugin',
    body: 'Install the ChatScan plugin in your desktop AI client. Pair over Wi-Fi, or use the same Apple Account for optional iCloud Drive sync.',
  },
  {
    title: 'Ask',
    body: 'Ask Codex to transcribe your latest scan and save one transcript.md alongside it.',
  },
] as const;

const SYNC_MESSAGES: Record<ICloudSyncStatus, string> = {
  syncing: 'Exporting finished scans…',
  waiting: 'Waiting for your first finished scan.',
  exported: 'Exported to iCloud Drive. Apple syncs the files to your Mac.',
  partial: 'Some scans exported to iCloud Drive. Retry sync for the remaining scans.',
  unavailable: 'iCloud Drive is unavailable. Check iCloud Drive in iPhone Settings.',
  failed: 'The iCloud export couldn’t finish. Your scans are saved on this iPhone.',
  conflict: 'A document was changed on another device. Both versions are kept. Resolve the document conflict before exporting again.',
};

async function openGuide(): Promise<void> {
  await Linking.openURL(GUIDE_URL).catch(() => Alert.alert('Could not open the guide', GUIDE_URL));
}

export function ConnectAiScreen({ navigation }: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const store = useCaptureStore();

  // Opened by deep link there is nothing to go back to — the camera is home.
  function goBack(): void {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Camera');
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxxl }]}>
        <View style={[styles.topBar, { paddingTop: insets.top }]}>
          <BackButton onPress={goBack} />
        </View>

        <Text style={styles.title}>Connect your AI</Text>
        <Text style={styles.intro}>
          Give your desktop agent access to your documents using Wi-Fi or optional iCloud Drive.
        </Text>

        <WifiConnectionCard />

        <View style={[listGroup, styles.privacy]}>
          <View style={styles.syncRow}>
            <Text style={styles.syncLabel}>iCloud Drive sync</Text>
            <Switch
              accessibilityLabel="iCloud Drive sync"
              value={store.syncToICloud}
              onValueChange={store.setSyncToICloud}
              testID="icloud-sync-toggle"
            />
          </View>
          <Text style={styles.privacyBody} accessibilityLiveRegion="polite">
            {store.syncToICloud
              ? SYNC_MESSAGES[store.iCloudSyncStatus]
              : 'Finished scans stay on this iPhone. Turn on sync to send them to your iCloud Drive.'}
          </Text>
          {store.syncToICloud && (
            store.iCloudSyncStatus === 'failed'
            || store.iCloudSyncStatus === 'unavailable'
            || store.iCloudSyncStatus === 'partial'
          ) && (
            <PillButton label="Retry sync" variant="secondary" onPress={store.retryICloudSync} />
          )}
        </View>

        <View style={styles.steps}>
          {STEPS.map((step, i) => (
            <View key={step.title} style={styles.step}>
              <View style={[round.base, round.surface, styles.stepNumber]}>
                <Text style={styles.stepNumberText}>{i + 1}</Text>
              </View>
              <View style={styles.stepText}>
                <Text style={styles.stepTitle}>{step.title}</Text>
                <Text style={styles.stepBody}>{step.body}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={[listGroup, styles.privacy]}>
          <Text style={styles.privacyTitle}>What leaves your phone</Text>
          <Text style={styles.privacyBody}>
            When sync is on, finished scans go to your iCloud Drive. Turning it off stops new exports.
            Copies already in iCloud remain there. What your AI does with pages you ask it to read
            is governed by your account with its provider.
          </Text>
        </View>

        <PillButton
          label="Open the guide"
          icon="open-outline"
          variant="secondary"
          onPress={() => void openGuide()}
          style={styles.guide}
          testID="open-guide"
        />
        <PillButton
          label="Privacy policy"
          variant="secondary"
          onPress={() => void Linking.openURL(PRIVACY_URL).catch(() => Alert.alert('Could not open the privacy policy', PRIVACY_URL))}
          style={styles.guide}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { paddingHorizontal: margin },
  topBar: { marginHorizontal: -margin + space.sm, paddingBottom: space.md },

  title: { ...text.largeTitle, color: colors.ink },
  intro: { ...text.subhead, fontWeight: '400', color: colors.ink2, marginTop: space.xs },

  steps: { marginTop: space.xl, gap: space.xl },
  step: { flexDirection: 'row', gap: space.md },
  stepNumber: { width: 28, height: 28 },
  stepNumberText: { ...text.subhead, fontWeight: '600', color: colors.ink2 },
  stepText: { flex: 1, gap: space.xs },
  stepTitle: { ...text.headline, color: colors.ink },
  stepBody: { ...text.subhead, fontWeight: '400', color: colors.ink2 },

  privacy: { marginTop: space.xl, gap: space.sm },
  syncRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  syncLabel: { ...text.headline, color: colors.ink },
  privacyTitle: { ...text.headline, color: colors.ink },
  privacyBody: { ...text.subhead, fontWeight: '400', color: colors.ink2 },

  guide: { marginTop: space.xl },
});
