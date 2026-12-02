/**
 * Dev/test harness screens (docs/design/capture-flow.md §6) — the
 * simulator path, reachable ONLY through deep links (never linked from any
 * user-facing surface):
 *
 *   chatscan://dev/seed?n=4          → ingest n SYNTHETIC pages into the
 *                                      active draft through the real capture path
 *   chatscan://dev/dump-manifests    → write every document's manifest to
 *                                      documents/chatscan-manifests/<id>.json
 *                                      for host-side validation
 *   chatscan://dev/reset             → wipe the store (fresh-install state)
 *
 * All data is synthetic (assets/synthetic/*.png) — never content from a
 * real document.
 */
import { Directory, File, Paths } from 'expo-file-system';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { buildSyntheticPages } from '../lib/devseed';
import { syncedManifest } from '../lib/manifest';
import { useCaptureStore } from '../lib/store';
import { base, colors } from '../theme';
import type { RootStackParamList } from '../App';
import { CaptureManifest } from '@chatscan/schema';

type SeedProps = NativeStackScreenProps<RootStackParamList, 'DevSeed'>;

export function DevSeedScreen({ navigation, route }: SeedProps): React.JSX.Element {
  const store = useCaptureStore();
  const [log, setLog] = useState<string[]>([]);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!store.hydrated || done) return;
    setDone(true);
    void (async () => {
      const raw = route.params?.n;
      const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
      const n = Number.isFinite(parsed) && parsed > 0 ? Math.min(20, parsed) : 3;
      try {
        const lines: string[] = [`Seeding ${n} SYNTHETIC page(s) through the real capture path…`];
        store.ensureActiveSetup();
        const pages = await buildSyntheticPages(n);
        store.addPages(pages);
        lines.push(
          `Added to “${store.activeDocument?.name ?? 'draft'}”: ${pages.length} page(s), ` +
            `blobHash ${pages[0]?.blobHash.slice(0, 12)}…`,
        );
        setLog(lines);
      } catch (err) {
        setLog([`Seed failed: ${String(err)}`]);
      }
    })();
  }, [store, route.params?.n, done]);

  useEffect(() => {
    if (log.length > 0) {
      const timer = setTimeout(() => navigation.navigate('Camera'), 900);
      return () => clearTimeout(timer);
    }
  }, [log, navigation]);

  return (
    <ScrollView style={base.screen} contentContainerStyle={base.content}>
      <View style={base.card}>
        <Text style={base.sectionTitle}>Dev: seed synthetic pages</Text>
        <View style={styles.logRow}>
          <ActivityIndicator size="small" color={colors.ink} />
          {log.map((line, i) => (
            <Text key={i} style={base.caption}>
              {line}
            </Text>
          ))}
        </View>
      </View>
    </ScrollView>
  );
}

type DumpProps = NativeStackScreenProps<RootStackParamList, 'DevDump'>;

export function DevDumpScreen({ navigation }: DumpProps): React.JSX.Element {
  const store = useCaptureStore();
  const [log, setLog] = useState<string[]>([]);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!store.hydrated || done) return;
    setDone(true);
    try {
      const dir = new Directory(Paths.document, 'chatscan-manifests');
      if (!dir.exists) dir.create({ intermediates: true });
      const lines: string[] = [`Writing manifests to ${dir.uri}`];
      for (const doc of store.documents) {
        const manifest = syncedManifest(doc, store.documentPages(doc.id), store.session);
        const parsed = CaptureManifest.safeParse(manifest);
        const file = new File(dir, `${doc.id}.json`);
        file.write(JSON.stringify(manifest, null, 2));
        lines.push(`${doc.id} (${doc.name}): ${parsed.success ? 'VALID' : `INVALID: ${parsed.error.issues[0]?.message}`}`);
      }
      lines.push(`${store.documents.length} manifest(s) written. Pull them via the app container.`);
      setLog(lines);
    } catch (err) {
      setLog([`Dump failed: ${String(err)}`]);
    }
  }, [store, done]);

  return (
    <ScrollView style={base.screen} contentContainerStyle={base.content}>
      <View style={base.card}>
        <Text style={base.sectionTitle}>Dev: dump manifests</Text>
        {log.map((line, i) => (
          <Text key={i} style={base.caption}>
            {line}
          </Text>
        ))}
        <Pressable onPress={navigation.goBack} hitSlop={6}>
          <Text style={styles.backLink}>← back to camera</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

type ResetProps = NativeStackScreenProps<RootStackParamList, 'DevReset'>;

export function DevResetScreen({ navigation }: ResetProps): React.JSX.Element {
  const store = useCaptureStore();
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!store.hydrated || done) return;
    setDone(true);
    store.resetAll();
    navigation.reset({ index: 0, routes: [{ name: 'Onboarding' }] });
  }, [store, done, navigation]);

  return (
    <View style={base.screen}>
      <Text style={base.caption}>Resetting store…</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  logRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  backLink: { color: colors.ink, fontWeight: '600', paddingVertical: 6 },
});
