/**
 * Enhancement proof (debug view): decodes the STORED original and STORED
 * enhanced JPEGs of a captured page fresh from disk (documents/pages/
 * originals/<hash>.jpg vs documents/pages/<hash>.jpg) and compares their
 * luma statistics — mean/std, percentiles, spread, glare-clip fraction —
 * proving the enhancement chain is visibly applied in the real capture path and
 * that both content-addressed variants exist side by side. The image toggle
 * is the before/after visual check (same control as review).
 */
import { File } from 'expo-file-system';
import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { computeLumaStats } from '../lib/enhance';
import type { LumaStats } from '../lib/enhance';
import { decodeJpeg } from '../lib/jpegjs';
import { useCaptureStore } from '../lib/store';
import { base, colors } from '../theme';
import type { StoredPage } from '../types';

export function ProofScreen(): React.JSX.Element {
  const store = useCaptureStore();
  const page = useMemo<StoredPage | undefined>(() => {
    const withOriginal = (p: StoredPage) => p.original !== undefined;
    for (const doc of [...store.documents].reverse()) {
      const found = store.documentPages(doc.id).find(withOriginal);
      if (found !== undefined) return found;
    }
    return undefined;
  }, [store.documents]);

  const [stats, setStats] = useState<{ before: LumaStats; after: LumaStats } | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [busy, setBusy] = useState(false);

  async function runProof(): Promise<void> {
    if (!page?.original) return;
    setBusy(true);
    try {
      const beforeImage = decodeJpeg(await new File(page.original.localUri).bytes());
      const afterImage = decodeJpeg(await new File(page.localUri).bytes());
      setStats({
        before: computeLumaStats(beforeImage.data),
        after: computeLumaStats(afterImage.data),
      });
    } catch (err) {
      Alert.alert('Proof failed', String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!page?.original) {
    return (
      <ScrollView style={base.screen} contentContainerStyle={base.content}>
        <View style={base.card}>
          <Text style={base.sectionTitle}>Enhancement proof (debug)</Text>
          <Text style={base.caption}>
            No page with a retained original yet — capture or import a page (or seed the
            synthetic exam) on the Capture screen, then return here.
          </Text>
        </View>
      </ScrollView>
    );
  }

  const rows: Array<[string, string, string]> = stats
    ? [
        ['mean luma', stats.before.mean.toFixed(1), stats.after.mean.toFixed(1)],
        ['std (contrast)', stats.before.std.toFixed(1), stats.after.std.toFixed(1)],
        ['p1 (ink floor)', String(stats.before.p1), String(stats.after.p1)],
        ['p50 (paper)', String(stats.before.p50), String(stats.after.p50)],
        ['p99 (highlight)', String(stats.before.p99), String(stats.after.p99)],
        ['spread p99−p1', String(stats.before.spread), String(stats.after.spread)],
        ['glare clip ≥250', `${(stats.before.clipHigh * 100).toFixed(2)}%`, `${(stats.after.clipHigh * 100).toFixed(2)}%`],
      ]
    : [];

  return (
    <ScrollView style={base.screen} contentContainerStyle={base.content}>
      <View style={base.card}>
        <Text style={base.sectionTitle}>Enhancement proof — stored artifacts</Text>
        <Text style={base.caption}>
          Both variants decoded fresh from documents/pages (content-addressed):
          {'\n'}original {page.original.blobHash.slice(0, 12)}… · enhanced {page.blobHash.slice(0, 12)}…
        </Text>

        <Image
          source={{ uri: showOriginal ? page.original.localUri : page.localUri }}
          style={styles.preview}
          resizeMode="contain"
        />
        <View style={styles.toggleRow}>
          <Pressable
            style={[styles.toggleButton, !showOriginal && styles.toggleActive]}
            onPress={() => setShowOriginal(false)}
          >
            <Text style={[styles.toggleText, !showOriginal && styles.toggleActiveText]}>Enhanced</Text>
          </Pressable>
          <Pressable
            style={[styles.toggleButton, showOriginal && styles.toggleActive]}
            onPress={() => setShowOriginal(true)}
          >
            <Text style={[styles.toggleText, showOriginal && styles.toggleActiveText]}>Original</Text>
          </Pressable>
        </View>

        <Pressable style={base.button} onPress={() => void runProof()} disabled={busy}>
          <Text style={base.buttonText}>{stats ? 'Recompute luma stats' : 'Compute luma stats'}</Text>
        </Pressable>
        {busy && (
          <View style={styles.busyRow}>
            <ActivityIndicator size="small" color={colors.ink} />
            <Text style={base.caption}>Decoding stored JPEGs…</Text>
          </View>
        )}

        {stats && (
          <View style={styles.table}>
            <View style={styles.tableHeader}>
              <Text style={styles.tableHeadCell}>statistic</Text>
              <Text style={styles.tableHeadCell}>original</Text>
              <Text style={styles.tableHeadCell}>enhanced</Text>
            </View>
            {rows.map(([label, before, after]) => (
              <View key={label} style={styles.tableRow}>
                <Text style={styles.tableCellLabel}>{label}</Text>
                <Text style={styles.tableCell}>{before}</Text>
                <Text style={[styles.tableCell, styles.tableCellAfter]}>{after}</Text>
              </View>
            ))}
          </View>
        )}

        <Text style={base.caption}>
          Chain (src/lib/enhance.ts): 1 flat-field normalization with asymmetric local
          contrast (white-point + glare) → 2 paper-anchored contrast stretch → 3 mild
          unsharp. No binarization — pencil strokes survive; the original is the
          revert guard.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  preview: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: 8,
    backgroundColor: colors.line,
  },
  toggleRow: { flexDirection: 'row', gap: 8 },
  toggleButton: {
    flex: 1,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    paddingVertical: 8,
    alignItems: 'center',
  },
  toggleActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  toggleText: { color: colors.ink, fontWeight: '600', fontSize: 13 },
  toggleActiveText: { color: '#ffffff' },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  table: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: 8 },
  tableHeader: { flexDirection: 'row', backgroundColor: '#eef1f5', paddingVertical: 6 },
  tableHeadCell: { flex: 1, fontSize: 11, fontWeight: '700', color: colors.ink2, textAlign: 'center' },
  tableRow: { flexDirection: 'row', paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  tableCellLabel: { flex: 1, fontSize: 12, color: colors.ink, paddingLeft: 8 },
  tableCell: { flex: 1, fontSize: 12, color: colors.ink, textAlign: 'center' },
  tableCellAfter: { fontWeight: '700' },
});
