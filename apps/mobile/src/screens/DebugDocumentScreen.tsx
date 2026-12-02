/**
 * Debug: document (docs/design/capture-flow.md §15). DEVELOPER-ONLY.
 *
 * Everything engineer-facing that used to sit on the document screen lives
 * here: the storage id, the manifest validity (CaptureManifest.safeParse),
 * the manifest JSON, and "Share manifest JSON". Reachable only by deep link —
 * `chatscan://debug/document/<id>` — and from no user-facing screen.
 */
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import { CaptureManifest } from '@chatscan/schema';
import React, { useMemo } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BackButton, PillButton } from '../components/Button';
import { buildDocumentManifest } from '../lib/manifest';
import { useCaptureStore } from '../lib/store';
import { colors, margin, radius, space, text } from '../theme';
import type { RootStackParamList } from '../App';

type Props = NativeStackScreenProps<RootStackParamList, 'DebugDocument'>;

export function DebugDocumentScreen({ navigation, route }: Props): React.JSX.Element {
  const store = useCaptureStore();
  const insets = useSafeAreaInsets();
  const { documentId } = route.params;
  const document = store.documents.find((d) => d.id === documentId);
  const project = document !== undefined
    ? store.projects.find((p) => p.id === document.projectId)
    : undefined;
  const pages = useMemo(
    () => store.documentPages(documentId),
    [documentId, document?.pageIds, store],
  );
  const manifest = useMemo(
    () => (document !== undefined ? buildDocumentManifest(document, pages, store.session) : null),
    [document, pages, store.session],
  );
  const parsed = manifest !== null ? CaptureManifest.safeParse(manifest) : null;
  const json = useMemo(() => (manifest !== null ? JSON.stringify(manifest, null, 2) : ''), [manifest]);

  function goBack(): void {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Camera');
  }

  if (document === undefined) {
    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />
        <View style={[styles.topBar, { paddingTop: insets.top, marginHorizontal: space.sm }]}>
          <BackButton onPress={goBack} />
        </View>
        <Text style={styles.missing}>No document with id “{documentId}”.</Text>
      </View>
    );
  }

  // Narrowed above; a function declared below the guard needs its own binding.
  const doc = document;

  async function shareManifest(): Promise<void> {
    const dir = new Directory(Paths.cache, 'manifests');
    if (!dir.exists) dir.create({ intermediates: true });
    const file = new File(dir, `${doc.id}-c1-manifest.json`);
    file.write(json);
    if (!(await Sharing.isAvailableAsync())) {
      Alert.alert('Sharing unavailable', `Manifest written to ${file.uri}`);
      return;
    }
    await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: `Manifest ${doc.id}` });
  }

  const facts: Array<[string, string]> = [
    ['storage id (manifest examId)', document.id],
    ['display name', document.name],
    ['project', `${project?.name ?? '?'} (${project?.id ?? '?'})`],
    ['status', document.status],
    ['created', document.createdAt],
    ['finished', document.finishedAt ?? '—'],
    ['capture session', store.session.id],
    ['pages', String(pages.length)],
  ];

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxxl }]}>
        <View style={[styles.topBar, { paddingTop: insets.top, paddingBottom: 0, marginHorizontal: -margin + space.sm }]}>
          <BackButton onPress={goBack} />
        </View>
        <Text style={styles.title}>Debug: document</Text>
        <Text style={styles.note}>
          Developer view. Not reachable from any user-facing screen.
        </Text>

        <Section title="Record">
          {facts.map(([key, value]) => (
            <View key={key} style={styles.factRow}>
              <Text style={styles.factKey}>{key}</Text>
              <Text style={styles.factValue} selectable>
                {value}
              </Text>
            </View>
          ))}
        </Section>

        <Section title="Manifest validity">
          {parsed === null ? (
            <Text style={styles.mono}>no manifest</Text>
          ) : parsed.success ? (
            <Text style={[styles.verdict, styles.valid]}>VALID — CaptureManifest.safeParse</Text>
          ) : (
            <Text style={[styles.verdict, styles.invalid]} selectable>
              INVALID: {parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}
            </Text>
          )}
        </Section>

        <Section title="Pages">
          {pages.length === 0 && <Text style={styles.mono}>none</Text>}
          {pages.map((page, i) => (
            <Text key={page.blobHash} style={styles.mono} selectable>
              {i + 1}. {page.blobHash} {page.width}×{page.height}
              {page.original !== undefined ? ` · original ${page.original.blobHash}` : ' · no original'}
            </Text>
          ))}
        </Section>

        <Section title="CaptureManifest JSON" last>
          <ScrollView horizontal showsHorizontalScrollIndicator>
            <Text style={styles.mono} selectable>
              {json}
            </Text>
          </ScrollView>
          <Text style={styles.note}>
            Validate on host: node apps/mobile/scripts/validate-manifest.mjs {'<manifest.json>'}
          </Text>
        </Section>

        <PillButton label="Share manifest JSON" onPress={() => void shareManifest()} />
      </ScrollView>
    </View>
  );
}

function Section({ title, last = false, children }: {
  title: string;
  last?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <View style={[styles.section, last && styles.sectionLast]}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { paddingHorizontal: margin },
  topBar: { paddingBottom: 0 },
  title: { ...text.title, color: colors.ink },
  note: { ...text.footnote, color: colors.ink2, marginTop: space.xs },
  missing: { ...text.subhead, color: colors.ink2, margin: margin },

  section: {
    marginTop: space.lg,
    padding: space.lg,
    borderRadius: radius.card,
    backgroundColor: colors.surface2,
    gap: space.sm,
  },
  sectionLast: { marginBottom: space.lg },
  sectionTitle: { ...text.caption, color: colors.ink2, textTransform: 'uppercase', letterSpacing: 0.6 },
  factRow: { flexDirection: 'row', gap: space.md },
  factKey: { ...text.footnote, color: colors.ink2, width: 150 },
  factValue: { ...text.footnote, color: colors.ink, flex: 1 },
  verdict: { ...text.footnote, fontWeight: '600' },
  valid: { color: colors.saved },
  invalid: { color: colors.ink },
  mono: { fontFamily: 'Menlo', fontSize: 11, lineHeight: 16, color: colors.ink },
});
