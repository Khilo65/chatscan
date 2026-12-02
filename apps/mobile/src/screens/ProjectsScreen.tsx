/**
 * Projects gallery (docs/design/capture-flow.md S3 + Part B §13).
 *
 * White screen, no native header. Large title, then a two-column grid: each
 * project is a card — a square 2×2 cover collage of its most recent documents,
 * the name, and the document count. "New Project" is the last tile.
 *
 * Two things come off a card:
 *   - the collage / name → the camera with that project active (the home
 *     screen — scanning is what a project is for);
 *   - the small chevron → a sheet listing the project's documents, which is
 *     how a document is opened (rename / share / scan more live there), and
 *     where the project's default document type is changed (§24).
 */
import { StatusBar } from 'expo-status-bar';
import React, { useRef, useState } from 'react';
import {
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { BackButton, PillButton, TextButton } from '../components/Button';
import { DocumentTypePicker } from '../components/DocumentTypePicker';
import { Icon } from '../components/Icon';
import { ListRow } from '../components/ListRow';
import { Sheet, SheetSeparator } from '../components/Sheet';
import { TypeRow } from '../components/TypeRow';
import { documentTypeLabel } from '../lib/documentTypes';
import { countedDocuments, useCaptureStore } from '../lib/store';
import { colors, margin, radius, round, space, text } from '../theme';
import type { RootStackParamList } from '../App';
import type { DocumentType, StoredDocument, StoredProject } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Projects'>;

const COLLAGE_SLOTS = 4;
const GRID_GAP = space.lg;

/** Which form the document-type sheet is open for (null: closed). */
type TypeSheetFor = 'newProject' | 'projectDefault';

export function ProjectsScreen({ navigation }: Props): React.JSX.Element {
  const store = useCaptureStore();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const [docsProjectId, setDocsProjectId] = useState<string | null>(null);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectType, setNewProjectType] = useState<DocumentType | null>(null);
  const [newProjectFocused, setNewProjectFocused] = useState(false);
  const [typeSheetFor, setTypeSheetFor] = useState<TypeSheetFor | null>(null);
  // Set once the type picker has opened over the New Project sheet: coming
  // back to the form must not raise the keyboard again.
  const newProjectReopened = useRef(false);

  const cardWidth = Math.floor((windowWidth - 2 * margin - GRID_GAP) / 2);

  function goBack(): void {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Camera');
  }

  function openProject(projectId: string): void {
    store.setActiveProject(projectId);
    navigation.navigate('Camera');
  }

  function createProject(): void {
    const project = store.createProject(newProjectName, newProjectType);
    setNewProjectOpen(false);
    setNewProjectName('');
    setNewProjectType(null);
    openProject(project.id);
  }

  /** The New Project form fresh: blank name, no type, keyboard on the name. */
  function openNewProject(): void {
    setNewProjectName('');
    setNewProjectType(null);
    newProjectReopened.current = false;
    setNewProjectOpen(true);
  }

  /** A project's documents, most recent first (the next empty draft is not one). */
  function documentsOf(project: StoredProject): StoredDocument[] {
    return countedDocuments(store, project.id).reverse();
  }

  /** Cover collage: first page of each of the most recent documents, up to 4. */
  function coversOf(project: StoredProject): string[] {
    const covers: string[] = [];
    for (const doc of documentsOf(project)) {
      for (const hash of [...doc.pageIds].reverse()) {
        const page = store.pages[hash];
        if (page !== undefined) {
          covers.push(page.localUri);
          break;
        }
      }
      if (covers.length >= COLLAGE_SLOTS) break;
    }
    return covers;
  }

  /** First-page thumbnail for a document row. */
  function thumbOf(doc: StoredDocument): string | undefined {
    const first = doc.pageIds[0];
    return first !== undefined ? store.pages[first]?.localUri : undefined;
  }

  const docsProject = docsProjectId !== null
    ? store.projects.find((p) => p.id === docsProjectId)
    : undefined;
  const docsProjectDocuments = docsProject !== undefined ? documentsOf(docsProject) : [];
  const projectCount = store.projects.length;

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxxl }]}>
        <View style={[styles.topBar, { paddingTop: insets.top, marginHorizontal: -margin + space.sm, paddingBottom: 0 }]}>
          <BackButton onPress={goBack} />
        </View>
        <Text style={styles.title}>Projects</Text>
        <Text style={styles.subtitle}>
          {projectCount} project{projectCount === 1 ? '' : 's'} · on this phone
        </Text>

        <View style={styles.grid} testID="projects-grid">
          {store.projects.map((project) => {
            const covers = coversOf(project);
            const docs = documentsOf(project);
            return (
              <View key={project.id} style={{ width: cardWidth }}>
                <Pressable
                  style={({ pressed }) => [styles.collage, pressed && styles.pressed]}
                  onPress={() => openProject(project.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`${project.name}, ${docs.length} documents. Scan`}
                  testID={`project-card-${project.id}`}
                >
                  {/* No document yet: the placeholder glyph, centred. Otherwise the
                      cover fills the square — one document full-bleed, two side
                      by side full-height, and only the 2×2 grid (reading order)
                      from three upward. */}
                  {covers.length === 0 ? (
                    <View style={styles.collageEmpty} pointerEvents="none">
                      <Icon name="document-text-outline" size={36} color={colors.ink3} />
                    </View>
                  ) : covers.length === 1 ? (
                    <Image source={{ uri: covers[0] }} style={styles.collageCell} resizeMode="cover" />
                  ) : covers.length === 2 ? (
                    <View style={styles.collageRow}>
                      {covers.map((uri, i) => (
                        <Image key={i} source={{ uri }} style={styles.collageCell} resizeMode="cover" />
                      ))}
                    </View>
                  ) : (
                    [0, 1].map((row) => (
                      <View key={row} style={styles.collageRow}>
                        {[0, 1].map((column) => {
                          const uri = covers[row * 2 + column];
                          return uri !== undefined ? (
                            <Image key={column} source={{ uri }} style={styles.collageCell} resizeMode="cover" />
                          ) : (
                            <View key={column} style={styles.collageCell} />
                          );
                        })}
                      </View>
                    ))
                  )}
                </Pressable>
                <View style={styles.cardMeta}>
                  <Pressable
                    style={({ pressed }) => [styles.cardText, pressed && styles.pressed]}
                    onPress={() => openProject(project.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`${project.name}, ${docs.length} documents. Scan`}
                  >
                    <Text style={styles.cardName} numberOfLines={1}>
                      {project.name}
                    </Text>
                    <Text style={styles.cardCount}>
                      {docs.length} document{docs.length === 1 ? '' : 's'}
                    </Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [round.base, round.surface, styles.cardChevron, pressed && styles.pressed]}
                    onPress={() => setDocsProjectId(project.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`${project.name}: show documents`}
                    testID={`project-documents-${project.id}`}
                  >
                    <Icon name="chevron-forward" size={16} color={colors.ink2} />
                  </Pressable>
                </View>
              </View>
            );
          })}

          <Pressable
            style={({ pressed }) => [styles.newTile, { width: cardWidth }, pressed && styles.pressed]}
            onPress={openNewProject}
            accessibilityRole="button"
            accessibilityLabel="New project"
            testID="gallery-new-project"
          >
            <Icon name="add" size={32} color={colors.ink3} />
            <Text style={styles.newTileText}>New Project</Text>
          </Pressable>
        </View>

        {projectCount === 0 && <Text style={styles.empty}>No projects yet.</Text>}
      </ScrollView>

      {/* A project's documents, and the type its new documents start with */}
      <Sheet
        visible={docsProject !== undefined && typeSheetFor === null}
        title={docsProject?.name ?? ''}
        subtitle={`${docsProjectDocuments.length} document${docsProjectDocuments.length === 1 ? '' : 's'}`}
        onClose={() => setDocsProjectId(null)}
        testID="documents-sheet"
        footer={
          <PillButton
            label="Scan in this project"
            icon="camera-outline"
            onPress={() => {
              if (docsProject !== undefined) openProject(docsProject.id);
              setDocsProjectId(null);
            }}
          />
        }
      >
        {docsProjectDocuments.length === 0 && (
          <Text style={styles.sheetEmpty}>No documents yet.</Text>
        )}
        {docsProjectDocuments.map((doc, i) => {
          const thumb = thumbOf(doc);
          const count = doc.pageIds.length;
          return (
            <View key={doc.id}>
              <Pressable
                style={({ pressed }) => [styles.docRow, pressed && styles.pressed]}
                onPress={() => {
                  setDocsProjectId(null);
                  navigation.navigate('DocumentDetail', { documentId: doc.id });
                }}
                accessibilityRole="button"
                accessibilityLabel={`${doc.name}, ${count} pages`}
                testID={`document-row-${doc.id}`}
              >
                <View style={styles.docThumb}>
                  {thumb !== undefined && (
                    <Image source={{ uri: thumb }} style={styles.docThumbImage} resizeMode="cover" />
                  )}
                </View>
                <View style={styles.docText}>
                  <Text style={styles.docName} numberOfLines={1}>
                    {doc.name}
                  </Text>
                  <Text style={styles.docMeta}>
                    {count} page{count === 1 ? '' : 's'} ·{' '}
                    {doc.status === 'draft' ? 'In progress' : 'Saved'}
                  </Text>
                </View>
                <Icon name="chevron-forward" size={16} color={colors.ink3} />
              </Pressable>
              {i < docsProjectDocuments.length - 1 && (
                <SheetSeparator inset={44 + space.md} />
              )}
            </View>
          );
        })}
        {/* The project's default document type (§24) */}
        {docsProject !== undefined && (
          <View style={styles.defaultTypeRow}>
            {docsProjectDocuments.length > 0 && <SheetSeparator inset={0} />}
            <ListRow
              icon="pricetag-outline"
              label="Default type"
              meta={documentTypeLabel(docsProject.documentType)}
              onPress={() => setTypeSheetFor('projectDefault')}
              last
              testID={`project-default-type-${docsProject.id}`}
            />
          </View>
        )}
      </Sheet>

      {/* New project */}
      <Sheet
        visible={newProjectOpen && typeSheetFor === null}
        title="New Project"
        onClose={() => setNewProjectOpen(false)}
        testID="new-project-sheet"
        footer={
          <>
            <PillButton
              label={`Create “${newProjectName.trim().length > 0 ? newProjectName.trim() : `Project ${store.nextProjectSeq}`}”`}
              onPress={createProject}
              testID="create-project"
            />
            <View style={styles.cancelRow}>
              <TextButton label="Cancel" onPress={() => setNewProjectOpen(false)} />
            </View>
          </>
        }
      >
        <TextInput
          style={[styles.nameField, newProjectFocused && styles.nameFieldFocused]}
          placeholder="Project name"
          placeholderTextColor={colors.ink3}
          value={newProjectName}
          onChangeText={setNewProjectName}
          onFocus={() => setNewProjectFocused(true)}
          onBlur={() => setNewProjectFocused(false)}
          onSubmitEditing={createProject}
          returnKeyType="done"
          maxLength={60}
          autoFocus={!newProjectReopened.current}
          selectionColor={colors.ink}
          cursorColor={colors.ink}
          accessibilityLabel="Project name"
          testID="new-project-input"
        />
        <Text style={styles.sheetHint}>
          Leave it blank and we’ll call it “Project {store.nextProjectSeq}”.
        </Text>
        {/* Optional (§24): the type this project's documents start with. */}
        <View style={styles.typeRow}>
          <TypeRow
            value={newProjectType}
            onPress={() => {
              // The keyboard would only take height from the picker.
              Keyboard.dismiss();
              newProjectReopened.current = true;
              setTypeSheetFor('newProject');
            }}
            testID="new-project-type"
          />
        </View>
      </Sheet>

      {/* Document type (§24): for the New Project form or a project's
          default. Choosing — or closing — returns to the sheet it came from. */}
      <Sheet
        visible={typeSheetFor !== null}
        title="Document type"
        subtitle="New documents in this project start with it. You can change any document later."
        onClose={() => setTypeSheetFor(null)}
        testID="type-sheet"
      >
        <DocumentTypePicker
          value={
            typeSheetFor === 'projectDefault' ? (docsProject?.documentType ?? null) : newProjectType
          }
          onChange={(type) => {
            if (typeSheetFor === 'projectDefault' && docsProject !== undefined) {
              store.setProjectDocumentType(docsProject.id, type);
            } else {
              setNewProjectType(type);
            }
            setTypeSheetFor(null);
          }}
          testPrefix={
            typeSheetFor === 'projectDefault' ? 'default-type-option' : 'project-type-option'
          }
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { paddingHorizontal: margin },
  topBar: { paddingBottom: 0 },
  pressed: { opacity: 0.7 },

  title: { ...text.largeTitle, color: colors.ink },
  subtitle: { ...text.subhead, fontWeight: '400', color: colors.ink2, marginTop: space.xs, marginBottom: space.xl },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GRID_GAP },
  collage: {
    aspectRatio: 1,
    borderRadius: radius.card,
    overflow: 'hidden',
    padding: 2,
    backgroundColor: colors.surface2,
  },
  // Two rows share the square's height; one row (two covers) takes all of it.
  collageRow: { flex: 1, flexDirection: 'row', gap: 2 },
  collageCell: { flex: 1, borderRadius: radius.thumb, backgroundColor: colors.surface2 },
  collageEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  cardMeta: { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  cardText: { flex: 1 },
  cardName: { ...text.body, fontWeight: '600', color: colors.ink },
  cardCount: { ...text.footnote, color: colors.ink2, marginTop: 1 },
  cardChevron: { width: 28, height: 28, borderRadius: 14 },

  newTile: {
    aspectRatio: 1,
    borderRadius: radius.card,
    backgroundColor: colors.surface2,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  newTileText: { ...text.subhead, fontWeight: '600', color: colors.ink2 },

  empty: { ...text.subhead, color: colors.ink2, marginTop: space.lg },

  docRow: { height: 76, flexDirection: 'row', alignItems: 'center', gap: space.md },
  docThumb: {
    width: 44,
    height: 56,
    borderRadius: radius.thumb,
    overflow: 'hidden',
    backgroundColor: colors.surface2,
  },
  docThumbImage: { width: '100%', height: '100%' },
  docText: { flex: 1 },
  docName: { ...text.body, fontWeight: '500', color: colors.ink },
  docMeta: { ...text.footnote, color: colors.ink2, marginTop: 1 },
  sheetEmpty: { ...text.subhead, color: colors.ink2, paddingVertical: space.md },

  nameField: {
    ...text.title,
    color: colors.ink,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  nameFieldFocused: { borderBottomWidth: 2, borderBottomColor: colors.ink },
  sheetHint: { ...text.footnote, color: colors.ink2, marginTop: space.sm },
  typeRow: { marginTop: space.md },
  cancelRow: { alignItems: 'center' },
  defaultTypeRow: { marginTop: space.md },
});
