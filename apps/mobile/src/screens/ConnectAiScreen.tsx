/**
 * Connect your AI (docs/design/capture-flow.md §19): the one screen
 * that explains agent mode. The app keeps documents on this phone and mirrors
 * finished ones into the synced folder; the user's own AI reads that
 * folder through the ChatScan plugin on their Mac. Nothing here performs a
 * connection — the screen explains, states exactly what leaves the phone,
 * and opens the guide.
 *
 * The install commands live in the guide alone (docs/agent-mode.md): they
 * depend on how the plugin is published, and a copy in the app would go stale.
 */
import { Linking } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BackButton, PillButton } from '../components/Button';
import { listGroup } from '../components/ListRow';
import { colors, margin, round, space, text } from '../theme';
import type { RootStackParamList } from '../App';

type Props = NativeStackScreenProps<RootStackParamList, 'ConnectAi'>;

const GUIDE_URL = 'https://github.com/Khilo65/chatscan/blob/main/docs/agent-mode.md';

const STEPS = [
  {
    title: 'Your documents, in Files',
    body: 'Finished documents appear under Files → On My iPhone → ChatScan, one folder per document. Copy that folder to your Mac, through iCloud Drive or a cable.',
  },
  {
    title: 'Add the ChatScan plugin',
    body: 'In Claude Code, Codex or ChatGPT, add the ChatScan plugin and point it at the folder. The guide has the exact steps for each.',
  },
  {
    title: 'Ask',
    body: 'Then just ask — for example: evaluate the lab report against its brief. Pages you marked as covers stay hidden unless you say otherwise.',
  },
] as const;

async function openGuide(): Promise<void> {
  // The repository is private for now, so the link opens only for its owner;
  // show the address rather than failing silently.
  await Linking.openURL(GUIDE_URL).catch(() => Alert.alert('Could not open the guide', GUIDE_URL));
}

export function ConnectAiScreen({ navigation }: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();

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
          ChatScan keeps your documents on this phone. To have an AI read or evaluate them, connect one
          you already use — through the ChatScan plugin on your Mac. It reads the folder ChatScan
          keeps in Files; the app itself uploads nothing.
        </Text>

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
            ChatScan never sends your documents anywhere. They leave this phone only when you move
            them — through Files, iCloud, or your own AI agent reading that folder. What your agent
            does with them is governed by your account with its provider.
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
  privacyTitle: { ...text.headline, color: colors.ink },
  privacyBody: { ...text.subhead, fontWeight: '400', color: colors.ink2 },

  guide: { marginTop: space.xl },
});
