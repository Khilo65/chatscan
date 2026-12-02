/**
 * Document detail (docs/design/capture-flow.md S4 + Part B §14).
 *
 * White screen, no native header. Top to bottom: back control · large title
 * (the document's name) · "Project · N pages" · Enhanced | Original switch ·
 * the page grid · [Scan more pages] (the one main action) · a short list of
 * secondary actions (Rename, Share, Cover page, Type, Connect your AI — Part C
 * §18–§19 and Part E §24 for the last three).
 *
 * Nothing developer-facing appears here: the storage id, the manifest
 * validity badge and the manifest JSON moved to the debug screen
 * (`debug/document/:id`, §15).
 *
 * Share sends the document itself — its enhanced pages as one PDF (the share
 * API takes a single file). If the PDF cannot be built, the first page image
 * is shared rather than nothing.
 */
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { StatusBar } from 'expo-status-bar';
import React, { useMemo, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BackButton, PillButton, TextButton } from '../components/Button';
import { DocumentTypePicker } from '../components/DocumentTypePicker';
import { Icon } from '../components/Icon';
import { ListRow, listGroup } from '../components/ListRow';
import { SegmentedControl } from '../components/SegmentedControl';
import { Sheet } from '../components/Sheet';
import { documentTypeLabel } from '../lib/documentTypes';
import { coverPageIndices } from '../lib/manifest';
import { buildPdf, pdfFileName, type PdfPage } from '../lib/pdf';
import { useCaptureStore } from '../lib/store';
import { colors, margin, radius, space, text, white } from '../theme';
import type { RootStackParamList } from '../App';

type Props = NativeStackScreenProps<RootStackParamList, 'DocumentDetail'>;
type PageVariant = 'enhanced' | 'original';

const VARIANTS = [
  { value: 'enhanced', label: 'Enhanced' } as const,
  { value: 'original', label: 'Original' } as const,
];

export function DocumentDetailScreen({ navigation, route }: Props): React.JSX.Element {
  const store = useCaptureStore();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { documentId } = route.params;
  const document = store.documents.find((d) => d.id === documentId);
  const project = document !== undefined
    ? store.projects.find((p) => p.id === document.projectId)
    : undefined;
  const pages = useMemo(
    () => store.documentPages(documentId),
    [documentId, document?.pageIds, store],
  );

  const [variant, setVariant] = useState<PageVariant>('enhanced');
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameFocused, setRenameFocused] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);

  // Opened by deep link there is nothing to go back to — the camera is home.
  function goBack(): void {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Camera');
  }

  function backToCamera(): void {
    navigation.reset({ index: 0, routes: [{ name: 'Camera' }] });
  }

  // Three columns with 8-pt gaps inside the 20-pt screen margins.
  const cellWidth = Math.floor((windowWidth - 2 * margin - 2 * space.sm) / 3);

  if (document === undefined) {
    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />
        <View style={[styles.topBar, { paddingTop: insets.top, marginHorizontal: space.sm }]}>
          <BackButton onPress={goBack} />
        </View>
        {/* The back control stays top-left as on every screen; the message sits
            in the middle with the way out under it. (This branch has no screen
            padding, so the top bar takes its own margin.) */}
        <View style={styles.missing}>
          <Icon name="document-text-outline" size={44} color={colors.ink3} />
          <Text style={styles.missingText}>This document no longer exists.</Text>
          <PillButton label="Back to camera" onPress={backToCamera} />
        </View>
      </View>
    );
  }

  const doc = document; // narrowed above — one stable binding for the handlers

  function openRename(): void {
    setRenameDraft(doc.name);
    setRenameOpen(true);
  }

  function saveRename(): void {
    store.renameDocument(doc.id, renameDraft);
    setRenameOpen(false);
  }

  function scanMore(): void {
    store.reopenDocumentAsDraft(doc.id);
    navigation.navigate('Camera');
  }

  async function share(): Promise<void> {
    const firstPage = pages[0];
    if (firstPage === undefined) return;
    try {
      const pdfPages: PdfPage[] = [];
      for (const page of pages) {
        pdfPages.push({ jpeg: await new File(page.localUri).bytes(), width: page.width, height: page.height });
      }
      const dir = new Directory(Paths.cache, 'exports');
      if (!dir.exists) dir.create({ intermediates: true });
      const file = new File(dir, pdfFileName(doc.name, doc.id));
      file.write(buildPdf(pdfPages));
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('Sharing unavailable', `The PDF was saved to ${file.uri}.`);
        return;
      }
      await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', dialogTitle: doc.name });
    } catch (err) {
      // Preferred form failed (e.g. a page file could not be read): offer the
      // first page image instead of nothing.
      try {
        await Sharing.shareAsync(firstPage.localUri, { mimeType: 'image/jpeg', dialogTitle: doc.name });
      } catch {
        Alert.alert('Could not share', String(err));
      }
    }
  }

  const inProgress = doc.status === 'draft';
  const pageWord = `page${pages.length === 1 ? '' : 's'}`;
  const coverPages = coverPageIndices(doc, pages);
  const coverNumbers = coverPages.map((index) => index + 1);
  const coverMeta = coverNumbers.length === 0
    ? 'None'
    : coverNumbers.length === 1
      ? `Page ${coverNumbers[0]}`
      : `Pages ${coverNumbers.join(', ')}`;

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxxl }]}
      >
        <View style={[styles.topBar, { paddingTop: insets.top }]}>
          <BackButton onPress={goBack} />
        </View>

        <Text style={styles.title} numberOfLines={2} testID="document-title">
          {doc.name}
        </Text>
        <Text style={styles.subtitle}>
          {project?.name ?? 'Project'}
          {pages.length > 0 ? ` · ${pages.length} ${pageWord}` : ''}
          {inProgress ? ' · in progress' : ''}
        </Text>

        {pages.length > 0 ? (
          <>
            <View style={styles.switchRow}>
              <SegmentedControl
                segments={VARIANTS}
                value={variant}
                onChange={setVariant}
                testID="page-variant"
              />
            </View>
            <View style={styles.grid} testID="page-grid">
              {pages.map((page, i) => {
                const showOriginal = variant === 'original' && page.original !== undefined;
                return (
                  <View key={page.blobHash} style={[styles.cell, { width: cellWidth, height: Math.round((cellWidth * 4) / 3) }]}>
                    <Image
                      source={{ uri: showOriginal ? (page.original?.localUri ?? page.localUri) : page.localUri }}
                      style={styles.cellImage}
                      resizeMode="cover"
                    />
                    <View style={styles.cellBadge}>
                      <Text style={styles.cellBadgeText}>{i + 1}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          </>
        ) : (
          <View
            style={[
              styles.cell,
              styles.cellEmpty,
              { width: cellWidth, height: Math.round((cellWidth * 4) / 3) },
            ]}
          >
            <Icon name="camera-outline" size={28} color={colors.ink3} />
            <Text style={styles.emptyText}>No pages yet</Text>
          </View>
        )}

        <PillButton
          label={pages.length === 0 ? 'Scan pages' : 'Scan more pages'}
          icon="camera-outline"
          onPress={scanMore}
          style={styles.scanMore}
          testID="scan-more"
        />

        <View style={[listGroup, styles.actions]}>
          <ListRow icon="create-outline" label="Rename" onPress={openRename} testID="rename" />
          <ListRow
            icon="share-outline"
            label="Share"
            onPress={() => void share()}
            disabled={pages.length === 0}
            testID="share"
          />
          <ListRow
            icon="document-lock-outline"
            label="Cover page"
            meta={coverMeta}
            onPress={() => setCoverOpen(true)}
            disabled={pages.length === 0}
            testID="cover-page"
          />
          <ListRow
            icon="pricetag-outline"
            label="Type"
            meta={documentTypeLabel(doc.type)}
            onPress={() => setTypeOpen(true)}
            testID="document-type"
          />
          <ListRow
            icon="sparkles-outline"
            label="Connect your AI"
            onPress={() => navigation.navigate('ConnectAi')}
            last
            testID="connect-ai"
          />
        </View>
      </ScrollView>

      <Sheet
        visible={renameOpen}
        title="Rename document"
        onClose={() => setRenameOpen(false)}
        testID="rename-sheet"
        footer={
          <>
            <PillButton label="Save name" onPress={saveRename} testID="rename-save" />
            <View style={styles.cancelRow}>
              <TextButton label="Cancel" onPress={() => setRenameOpen(false)} />
            </View>
          </>
        }
      >
        <TextInput
          style={[styles.renameField, renameFocused && styles.renameFieldFocused]}
          value={renameDraft}
          onChangeText={setRenameDraft}
          onFocus={() => setRenameFocused(true)}
          onBlur={() => setRenameFocused(false)}
          onSubmitEditing={saveRename}
          returnKeyType="done"
          maxLength={60}
          autoFocus
          selectionColor={colors.ink}
          cursorColor={colors.ink}
          accessibilityLabel="Document name"
          testID="rename-input"
        />
        <Text style={styles.sheetHint}>A blank name keeps the current one.</Text>
      </Sheet>

      {/* Cover pages (§18): tap a page to mark or unmark it; Done only closes. */}
      <Sheet
        visible={coverOpen}
        title="Cover page"
        subtitle="Pages with names or IDs on them. Your AI skips them unless you say otherwise."
        onClose={() => setCoverOpen(false)}
        testID="cover-sheet"
        footer={<PillButton label="Done" onPress={() => setCoverOpen(false)} testID="cover-done" />}
      >
        <View style={styles.coverTiles}>
          {pages.map((page, i) => {
            const marked = coverPages.includes(i);
            return (
              <Pressable
                key={page.blobHash}
                style={({ pressed }) => [styles.coverTile, marked && styles.coverTileMarked, pressed && styles.pressed]}
                onPress={() => store.setCoverPage(doc.id, page.blobHash, !marked)}
                accessibilityRole="button"
                accessibilityState={{ selected: marked }}
                accessibilityLabel={`Page ${i + 1}${marked ? ', cover page' : ''}`}
                testID={`cover-tile-${i}`}
              >
                <Image source={{ uri: page.localUri }} style={styles.coverTileImage} resizeMode="cover" />
                <View style={styles.cellBadge}>
                  <Text style={styles.cellBadgeText}>{i + 1}</Text>
                </View>
                {marked && (
                  <View style={styles.coverCheck}>
                    <Icon name="checkmark" size={10} color={colors.white} />
                  </View>
                )}
              </Pressable>
            );
          })}
        </View>
      </Sheet>

      {/* Document type (§24): tap a row to choose; that also closes. */}
      <Sheet
        visible={typeOpen}
        title="Document type"
        subtitle="Tells your AI what it is reading."
        onClose={() => setTypeOpen(false)}
        testID="type-sheet"
      >
        <DocumentTypePicker
          value={doc.type ?? null}
          onChange={(type) => {
            store.setDocumentType(doc.id, type);
            setTypeOpen(false);
          }}
          testPrefix="type-option"
        />
      </Sheet>
    </View>
  );
}

/** Air under the back control's row. */
const topBarSpace = space.md;

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { paddingHorizontal: margin },
  topBar: { marginHorizontal: -margin + space.sm, paddingBottom: topBarSpace },

  title: { ...text.largeTitle, color: colors.ink },
  subtitle: { ...text.subhead, fontWeight: '400', color: colors.ink2, marginTop: space.xs },

  switchRow: { marginTop: space.xl, marginBottom: space.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cell: { borderRadius: radius.page, overflow: 'hidden', backgroundColor: colors.surface2 },
  cellImage: { width: '100%', height: '100%' },
  cellBadge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.glass,
  },
  cellBadgeText: { fontSize: 11, fontWeight: '600', color: white(0.95) },
  // Where the first page will sit, before there is one.
  cellEmpty: { marginTop: space.xl, alignItems: 'center', justifyContent: 'center', gap: space.xs },
  emptyText: { ...text.footnote, fontWeight: '500', color: colors.ink2 },

  scanMore: { marginTop: space.xl },
  actions: { marginTop: space.lg },

  coverTiles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  coverTile: {
    width: 64,
    height: 84,
    borderRadius: radius.thumb,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
    borderWidth: 2,
    borderColor: colors.surface,
  },
  coverTileMarked: { borderColor: colors.ink },
  coverTileImage: { width: '100%', height: '100%' },
  // Sits just outside the tile's top-right corner.
  coverCheck: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  renameField: {
    ...text.title,
    color: colors.ink,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  renameFieldFocused: { borderBottomWidth: 2, borderBottomColor: colors.ink },
  sheetHint: { ...text.footnote, color: colors.ink2, marginTop: space.sm },
  cancelRow: { alignItems: 'center' },

  missing: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: space.md },
  missingText: { ...text.subhead, fontWeight: '400', color: colors.ink2, marginBottom: space.sm },
});
