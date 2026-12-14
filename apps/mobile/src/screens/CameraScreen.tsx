/**
 * Camera-as-home (docs/design/capture-flow.md S2 + Part B §12): after
 * onboarding the app opens straight into the camera, every time, and the
 * camera NEVER closes during a run — finishing a document saves it and keeps
 * shooting. Design system v2: monochrome, white on black, real icons.
 *
 * Layout, top to bottom (safe-area aware; nothing is anchored to an edge):
 *
 *   [safe top] + 8
 *   context row (36)   project pill … live "N pages" pill (once it has pages)
 *   stage (flex 1)     equal flex spacers above and below the framing guide,
 *                      so the guide is vertically centred in the free space;
 *                      a fixed 44-pt hint block closes the stage, so the guide
 *                      does not jump when the hint or the page pill appears.
 *   page pill (56+12)  last page thumbnail + count; reserved even when empty.
 *   controls (66)      three equal columns — the shutter is therefore always
 *                      exactly centred, whatever the side labels weigh.
 *   12 + [safe bottom]
 *
 * Capture is tap-to-shoot. Page files are saved as they come in.
 */
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { StatusBar } from 'expo-status-bar';
import { CameraView, useCameraPermissions } from 'expo-camera';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Alert,
  Easing,
  Image,
  Platform,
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
import { PillButton, TextButton } from '../components/Button';
import { Icon } from '../components/Icon';
import { Sheet, SheetSeparator } from '../components/Sheet';
import { prepareCapture, type RawCapture } from '../lib/images';
import { countedDocuments, useCaptureStore } from '../lib/store';
import { colors, margin, radius, round, size, space, text, white } from '../theme';
import type { RootStackParamList } from '../App';
import { OnboardingScreen } from './OnboardingScreen';
import type { StoredPage } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Camera'>;

/** Framing guide: side margin, widest it may get, and the gap it keeps. */
const GUIDE_SIDE = 32;
const GUIDE_MAX_WIDTH = 320;
const GUIDE_MIN_GAP = space.lg;
/** Fixed block under the guide that holds the hint (and keeps the layout still). */
const HINT_BLOCK = 44;
/** Page pill footprint including its top margin. */
const PILL_BLOCK = 56 + space.md;
/** The shutter ring overhangs the 44-pt control row by this much on top. */
const RING_OVERHANG = (76 - size.round) / 2;
// The normalized page is capped at 1600px. A 1920px preset avoids a
// full-resolution still while keeping enough pixels for that output.
const IOS_PICTURE_SIZE = '1920x1080';

export function CameraScreen({ navigation }: Props): React.JSX.Element {
  const store = useCaptureStore();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [ready, setReady] = useState(false);
  const [noCamera, setNoCamera] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const inputInFlight = useRef(false);
  const finishRequested = useRef<string | null>(null);
  const savingOriginals = useRef(Promise.resolve());
  const nextCapture = useRef(0);
  const [pendingPreviews, setPendingPreviews] = useState<Array<{ id: number; documentId: string; uri: string }>>([]);
  const currentStore = useRef(store);
  currentStore.current = store;

  // Self-heal: active project + draft must exist once onboarded (covers the
  // migrated-v1 path and any partially-persisted state).
  useEffect(() => {
    if (store.hydrated && store.onboardingDone) store.ensureActiveSetup();
  }, [store.hydrated, store.onboardingDone]);

  // Ask once on entering the camera home — but only after onboarding: a new
  // user should not get a camera prompt over the first-run cards.
  useEffect(() => {
    if (store.hydrated && store.onboardingDone && permission && !permission.granted && permission.canAskAgain) {
      void requestPermission();
    }
  }, [store.hydrated, store.onboardingDone, permission?.granted, permission?.canAskAgain, requestPermission]);

  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  // ---- capture ----------------------------------------------------------
  function queueOriginals(documentId: string, shots: RawCapture[]): void {
    const queued = shots.map((shot) => ({
      id: nextCapture.current++,
      documentId,
      uri: shot.uri,
      shot,
    }));
    setPendingPreviews((previous) => [...previous, ...queued]);

    // Only native image normalization and file I/O run while shooting.
    // Keep commits in shutter order, even when the next shot is already ready.
    savingOriginals.current = savingOriginals.current.then(async () => {
      for (const capture of queued) {
        try {
          const original = await prepareCapture(capture.shot);
          currentStore.current.addPages([original], capture.documentId);
        } catch (error) {
          Alert.alert('Could not save page', String(error));
        } finally {
          setPendingPreviews((previous) => previous.filter((page) => page.id !== capture.id));
        }
      }
    });
  }

  async function takePhoto(): Promise<void> {
    const documentId = store.activeDocument?.id;
    if (!cameraRef.current || documentId === undefined || inputInFlight.current) return;
    inputInFlight.current = true;
    setBusy('Capturing…');
    try {
      const shot = await cameraRef.current.takePictureAsync({ quality: 1 });
      if (shot) queueOriginals(documentId, [shot]);
    } catch {
      // The simulator has no camera. The photo library remains available.
      setNoCamera(true);
    } finally {
      inputInFlight.current = false;
      setBusy(null);
    }
  }

  async function importFromLibrary(): Promise<void> {
    const documentId = store.activeDocument?.id;
    if (documentId === undefined || inputInFlight.current) return;
    inputInFlight.current = true;
    setBusy('Opening photo library…');
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Permission needed', 'Importing pages requires photo library access.');
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 200,
        quality: 1,
        exif: false,
      });
      if (!result.canceled) queueOriginals(documentId, result.assets);
    } catch (error) {
      Alert.alert('Could not import pages', String(error));
    } finally {
      inputInFlight.current = false;
      setBusy(null);
    }
  }

  // ---- finish flow ------------------------------------------------------
  const draft = store.activeDocument;
  const draftPreviews = pendingPreviews.filter((page) => page.documentId === draft?.id);
  const pageCount = (draft?.pageIds.length ?? 0) + draftPreviews.length;
  const canFinish = pageCount > 0 && busy === null;
  const [toastTitle, setToastTitle] = useState<string | null>(null);
  const [toastSub, setToastSub] = useState('');
  const [saving, setSaving] = useState(false);
  const toastAnim = useRef(new Animated.Value(0)).current;
  const morph = useRef(new Animated.Value(0)).current;
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function showToast(title: string, sub: string): void {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToastTitle(title);
    setToastSub(sub);
    Animated.timing(toastAnim, { toValue: 1, duration: 200, useNativeDriver: true }).start();
    toastTimer.current = setTimeout(() => {
      Animated.timing(toastAnim, { toValue: 0, duration: 200, useNativeDriver: true }).start(() =>
        setToastTitle(null),
      );
    }, 2000);
  }

  function requestFinish(): void {
    if (!canFinish || !draft || inputInFlight.current) return;
    inputInFlight.current = true;
    finishRequested.current = draft.id;
    setBusy('Saving document…');
  }

  // Wait for the render that sees the last original committed to the store.
  // Reading the store straight after the queue resolves could miss that page.
  useEffect(() => {
    const documentId = finishRequested.current;
    if (documentId === null || pendingPreviews.some((page) => page.documentId === documentId)) return;
    finishRequested.current = null;
    finish(documentId);
  });

  function finish(documentId: string): void {
    try {
      const current = currentStore.current;
      if (current.activeDocument?.id !== documentId) return;
      const doc = current.finishActiveDocument();
      if (!doc) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      const pages = doc.pageIds.length;
      showToast(doc.name + ' saved', `${pages} page${pages === 1 ? '' : 's'}`);
      setSaving(true);
      Animated.sequence([
        Animated.timing(morph, { toValue: 1, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: false }),
        Animated.delay(500),
        Animated.timing(morph, { toValue: 0, duration: 180, useNativeDriver: false }),
      ]).start(() => setSaving(false));
    } catch (error) {
      Alert.alert('Could not finish document', String(error));
    } finally {
      inputInFlight.current = false;
      setBusy(null);
    }
  }

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    },
    [],
  );

  // ---- page pill / tray -------------------------------------------------
  const [trayOpen, setTrayOpen] = useState(false);
  const trayAnim = useRef(new Animated.Value(0)).current;
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [previewOriginal, setPreviewOriginal] = useState(false);

  function toggleTray(open: boolean): void {
    setTrayOpen(open);
    Animated.timing(trayAnim, { toValue: open ? 1 : 0, duration: 250, useNativeDriver: true }).start();
    if (!open) setPreviewIndex(null);
  }

  const trayPages: StoredPage[] = useMemo(
    () => (draft ? store.documentPages(draft.id) : []),
    [draft, draft?.pageIds, store],
  );
  const lastShotUri = draftPreviews.at(-1)?.uri ?? trayPages.at(-1)?.localUri;

  // ---- project sheet ----------------------------------------------------
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetMode, setSheetMode] = useState<'list' | 'new'>('list');
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectFocused, setNewProjectFocused] = useState(false);

  function openSheet(): void {
    setSheetMode('list');
    setNewProjectName('');
    setSheetOpen(true);
  }

  function createProjectAndClose(): void {
    store.createProject(newProjectName);
    setSheetOpen(false);
  }

  // ---- framing-guide geometry -------------------------------------------
  // The guide is 3:4, never wider than the stage minus its side margins, and
  // never taller than the stage can centre (hint block + a gap on both sides).
  const [stageHeight, setStageHeight] = useState(0);
  const guideWidth = useMemo(() => {
    const byWidth = Math.min(windowWidth - 2 * GUIDE_SIDE, GUIDE_MAX_WIDTH);
    const byHeight = ((stageHeight - HINT_BLOCK - 2 * GUIDE_MIN_GAP) * 3) / 4;
    return Math.max(120, Math.floor(Math.min(byWidth, byHeight)));
  }, [windowWidth, stageHeight]);
  const guideHeight = (guideWidth * 4) / 3;

  // ---- animated values --------------------------------------------------
  const finishBackground = morph.interpolate({
    inputRange: [0, 1],
    outputRange: [canFinish ? colors.white : colors.glass, colors.saved],
  });
  // Two stacked checks: ink on the white disc (ready), white on glass (idle),
  // white on the green disc (saved) — cross-faded by the morph value.
  const finishInkOpacity = morph.interpolate({ inputRange: [0, 1], outputRange: [canFinish ? 1 : 0, 0] });
  const finishWhiteOpacity = morph.interpolate({ inputRange: [0, 1], outputRange: [canFinish ? 0 : 0.4, 1] });
  const trayTranslate = trayAnim.interpolate({ inputRange: [0, 1], outputRange: [340, 0] });
  const toastTranslate = toastAnim.interpolate({ inputRange: [0, 1], outputRange: [-24, 0] });

  // Onboarding is first-launch-only and always precedes the camera, whatever
  // the entry point. It is RENDERED IN PLACE rather than redirected to: the
  // project's own link resolves to this screen, and a redirect could be
  // outrun by that link arriving, which left a new user on the camera.
  if (!store.hydrated) return <View style={styles.container} />;
  if (!store.onboardingDone) return <OnboardingScreen navigation={navigation} />;

  const projectName = store.activeProject?.name ?? 'Project';
  const docName = draft?.name ?? 'Document';
  const cameraLive = permission?.granted === true;
  const shutterEnabled = cameraLive && ready && draft !== null && busy === null;

  const hint = busy;
  const showIdleHint = pageCount === 0 && toastTitle === null;
  const idleHint = noCamera
    ? 'No camera here — import from your Library'
    : cameraLive && ready
      ? 'Fill the frame with the page'
      : cameraLive
        ? 'Starting camera…'
        : '';

  const previewPage = previewIndex !== null ? trayPages[previewIndex] : undefined;
  const previewCanCompare = previewPage?.original !== undefined
    && previewPage.original.blobHash !== previewPage.blobHash;
  const previewShowsOriginal = previewOriginal && previewCanCompare;

  return (
    <View style={styles.container}>
      {/* The viewfinder is black: the status bar must be light here. */}
      <StatusBar style="light" />
      {cameraLive ? (
        <CameraView
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          pictureSize={Platform.OS === 'ios' ? IOS_PICTURE_SIZE : undefined}
          onCameraReady={() => setReady(true)}
          onMountError={() => setNoCamera(true)}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.permissionPane]}>
          <Text style={styles.permissionTitle}>Your camera, your documents</Text>
          <Text style={styles.permissionBody}>
            ChatScan photographs document pages and saves them on this phone.
          </Text>
          <PillButton
            label="Allow camera access"
            variant="camera"
            onPress={() => void requestPermission()}
          />
        </View>
      )}

      <View style={[styles.layer, { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.md }]}>
        {/* Context row: one height, one style — project … live page count. */}
        <View style={styles.contextRow}>
          <Pressable
            style={({ pressed }) => [styles.pill, pressed ? styles.pressed : null]}
            onPress={openSheet}
            disabled={busy !== null}
            accessibilityLabel={`Project: ${projectName}. Change project`}
            testID="project-chip"
          >
            <Icon name="folder-open-outline" size={15} color={colors.white} />
            <Text style={styles.pillText} numberOfLines={1}>
              {projectName}
            </Text>
            <Icon name="chevron-down" size={12} color={white(0.7)} />
          </Pressable>
          {pageCount > 0 && (
            <View style={styles.pill} testID="document-chip">
              <Text style={styles.pillText}>
                {pageCount} page{pageCount === 1 ? '' : 's'}
              </Text>
            </View>
          )}
        </View>

        {/* Stage: the guide, centred. */}
        <View style={styles.stage} onLayout={(e) => setStageHeight(e.nativeEvent.layout.height)}>
          <View style={styles.spacer} />
          <Pressable
            style={{ width: guideWidth, height: guideHeight, opacity: stageHeight > 0 ? 1 : 0 }}
            onPress={() => void takePhoto()}
            disabled={!shutterEnabled}
            accessibilityRole="button"
            accessibilityLabel="Capture page"
            testID="framing-guide"
          >
            <View style={[styles.corner, styles.cornerTopLeft]} />
            <View style={[styles.corner, styles.cornerTopRight]} />
            <View style={[styles.corner, styles.cornerBottomLeft]} />
            <View style={[styles.corner, styles.cornerBottomRight]} />
          </Pressable>
          <View style={styles.spacer} />
          <View style={styles.hintBlock} pointerEvents="none">
            {busy !== null && <ActivityIndicator size="small" color={colors.white} />}
            {hint !== null ? (
              <Text style={styles.hintText} numberOfLines={1}>
                {hint}
              </Text>
            ) : showIdleHint && idleHint !== '' ? (
              <Text style={styles.hintText} numberOfLines={2}>
                {idleHint}
              </Text>
            ) : null}
          </View>

          {/* "Document saved" toast — over the lower third of the stage. */}
          {toastTitle !== null && (
            <Animated.View
              pointerEvents="none"
              style={[styles.toast, { opacity: toastAnim, transform: [{ translateY: toastTranslate }] }]}
            >
              <Icon name="checkmark-circle" size={18} color={colors.saved} />
              <Text style={styles.toastText} numberOfLines={1}>
                {toastTitle}
                <Text style={styles.toastSub}> · {toastSub}</Text>
              </Text>
            </Animated.View>
          )}
        </View>

        {/* Page pill (tray collapsed). Its footprint is always reserved. */}
        <View style={styles.pillBlock}>
          {lastShotUri !== undefined && !trayOpen && (
            <Pressable
              style={({ pressed }) => [styles.pagePill, pressed ? styles.pressed : null]}
              onPress={() => toggleTray(true)}
              disabled={busy !== null || draftPreviews.length > 0}
              accessibilityLabel={`${pageCount} page${pageCount === 1 ? '' : 's'}. Review pages`}
              testID="page-pill"
            >
              <Image source={{ uri: lastShotUri }} style={styles.pagePillThumb} />
              <View style={styles.pagePillBadge}>
                <Text style={styles.pagePillBadgeText}>{pageCount}</Text>
              </View>
            </Pressable>
          )}
        </View>

        {/* Controls: Library | shutter | Finish — three equal columns. Hidden while
            the tray is open so they don't show through its translucent panel. */}
        <View style={[styles.controls, trayOpen && styles.hidden]}>
          <View style={styles.controlColumn}>
            <Pressable
              style={({ pressed }) => [round.base, round.glass, pressed ? styles.pressed : null]}
              onPress={() => void importFromLibrary()}
              disabled={busy !== null}
              accessibilityRole="button"
              accessibilityLabel="Import pages from your photo library"
              testID="library-button"
            >
              <Icon name="images-outline" size={22} color={colors.white} />
            </Pressable>
            <Text style={styles.controlLabel}>Library</Text>
          </View>

          <View style={styles.controlColumn}>
            <Pressable
              style={[styles.shutterRing, !shutterEnabled && styles.shutterIdle]}
              onPress={() => void takePhoto()}
              disabled={!shutterEnabled}
              accessibilityRole="button"
              accessibilityLabel="Capture page"
              testID="shutter"
            >
              {({ pressed }) => <View style={[styles.shutterDisc, pressed && styles.shutterDiscPressed]} />}
            </Pressable>
          </View>

          <View style={styles.controlColumn}>
            <Animated.View
              style={[round.base, !canFinish && styles.finishIdleBorder, { backgroundColor: finishBackground }]}
            >
              <Pressable
                onPress={requestFinish}
                disabled={!canFinish}
                style={styles.finishPress}
                accessibilityRole="button"
                accessibilityLabel="Finish document"
                testID="finish-button"
              >
                <Animated.View style={[fill, center, { opacity: finishInkOpacity }]} pointerEvents="none">
                  <Icon name="checkmark" size={22} color={colors.ink} />
                </Animated.View>
                <Animated.View style={[center, { opacity: finishWhiteOpacity }]} pointerEvents="none">
                  <Icon name="checkmark" size={22} color={colors.white} />
                </Animated.View>
              </Pressable>
            </Animated.View>
            <Text style={[styles.controlLabel, !canFinish && !saving && styles.controlLabelIdle]}>Finish</Text>
          </View>
        </View>
      </View>

      {/* Page tray (expanded, in place) */}
      {trayOpen && (
        <Pressable style={styles.scrim} onPress={() => toggleTray(false)} accessibilityLabel="Close pages" />
      )}
      <Animated.View
        pointerEvents={trayOpen ? 'auto' : 'none'}
        style={[styles.tray, { paddingBottom: insets.bottom + space.md, transform: [{ translateY: trayTranslate }] }]}
      >
        <View style={styles.trayHeader}>
          <Text style={styles.trayTitle} numberOfLines={1}>
            {docName} · {pageCount} page{pageCount === 1 ? '' : 's'}
          </Text>
          <TextButton label="Done" tone="white" onPress={() => toggleTray(false)} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.trayScroll} contentContainerStyle={styles.trayRow}>
          {trayPages.map((page, i) => (
            <View key={page.blobHash} style={styles.trayCell}>
              <Pressable
                onPress={() => {
                  setPreviewIndex(i);
                  setPreviewOriginal(false);
                }}
                accessibilityLabel={`Preview page ${i + 1}`}
              >
                <Image source={{ uri: page.localUri }} style={styles.trayThumb} />
                <View style={styles.trayIndexBadge}>
                  <Text style={styles.trayIndexText}>{i + 1}</Text>
                </View>
              </Pressable>
              <Pressable
                style={styles.trayRemove}
                onPress={() => store.removePage(page.blobHash)}
                hitSlop={8}
                accessibilityLabel={`Remove page ${i + 1}`}
              >
                <Icon name="close" size={12} color={colors.white} />
              </Pressable>
              <View style={styles.trayMove}>
                <Pressable
                  style={({ pressed }) => [styles.trayMoveButton, pressed && i > 0 ? styles.pressed : null]}
                  disabled={i === 0}
                  onPress={() => store.movePage(page.blobHash, -1)}
                  hitSlop={6}
                  accessibilityLabel={`Move page ${i + 1} earlier`}
                >
                  <Icon name="chevron-back" size={16} color={white(i === 0 ? 0.3 : 0.9)} />
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.trayMoveButton, pressed && i < trayPages.length - 1 ? styles.pressed : null]}
                  disabled={i === trayPages.length - 1}
                  onPress={() => store.movePage(page.blobHash, 1)}
                  hitSlop={6}
                  accessibilityLabel={`Move page ${i + 1} later`}
                >
                  <Icon name="chevron-forward" size={16} color={white(i === trayPages.length - 1 ? 0.3 : 0.9)} />
                </Pressable>
              </View>
            </View>
          ))}
        </ScrollView>
      </Animated.View>

      {/* Full page preview; tap the page to compare with the original. */}
      {previewPage !== undefined && previewIndex !== null && (
        <View style={styles.previewOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPreviewIndex(null)} accessibilityLabel="Close preview" />
          <Pressable
            onPress={() => setPreviewOriginal((v) => !v)}
            accessibilityLabel={previewCanCompare ? 'Compare original and enhanced page' : 'Page preview'}
            disabled={!previewCanCompare}
            style={styles.previewPress}
          >
            <Image
              source={{ uri: previewShowsOriginal ? (previewPage.original?.localUri ?? previewPage.localUri) : previewPage.localUri }}
              style={[styles.previewImage, { width: windowWidth - 48, height: Math.round(windowHeight * 0.72) }]}
              resizeMode="contain"
            />
          </Pressable>
          <Text style={styles.previewCaption}>
            Page {previewIndex + 1} of {trayPages.length}
            {previewCanCompare && (previewShowsOriginal
              ? ' · original — tap to compare'
              : ' · tap to compare original')}
          </Text>
          <Pressable
            style={({ pressed }) => [round.base, round.glass, styles.previewClose, { top: insets.top + space.sm }, pressed && styles.pressed]}
            onPress={() => setPreviewIndex(null)}
            accessibilityLabel="Close preview"
          >
            <Icon name="close" size={20} color={white(0.9)} />
          </Pressable>
        </View>
      )}

      {/* Project picker (the camera stays mounted underneath). */}
      <Sheet
        visible={sheetOpen && sheetMode === 'list'}
        title="Projects"
        onClose={() => setSheetOpen(false)}
        testID="project-sheet"
      >
        {store.projects.map((project) => {
          const docCount = countedDocuments(store, project.id).length;
          const isActive = project.id === store.activeProjectId;
          return (
            <View key={project.id}>
              <Pressable
                style={({ pressed }) => [styles.sheetRow, pressed ? styles.pressed : null]}
                onPress={() => {
                  store.setActiveProject(project.id);
                  setSheetOpen(false);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${project.name}, ${docCount} documents${isActive ? ', current' : ''}`}
              >
                <Text style={styles.sheetRowName} numberOfLines={1}>
                  {project.name}
                </Text>
                <Text style={styles.sheetRowMeta}>
                  {docCount} document{docCount === 1 ? '' : 's'}
                </Text>
                {isActive && <Icon name="checkmark" size={20} color={colors.ink} />}
              </Pressable>
              <SheetSeparator />
            </View>
          );
        })}
        {store.projects.length === 0 && <Text style={styles.sheetEmpty}>No projects yet.</Text>}
        <Pressable
          style={({ pressed }) => [styles.sheetRow, pressed ? styles.pressed : null]}
          onPress={() => setSheetMode('new')}
          accessibilityRole="button"
          testID="new-project-row"
        >
          <Icon name="add" size={22} color={colors.ink} />
          <Text style={styles.sheetRowAction}>New Project</Text>
        </Pressable>
        <SheetSeparator />
        <Pressable
          style={({ pressed }) => [styles.sheetRow, pressed ? styles.pressed : null]}
          onPress={() => {
            setSheetOpen(false);
            navigation.navigate('Projects');
          }}
          accessibilityRole="button"
          testID="view-all-projects"
        >
          <Text style={styles.sheetRowName}>View all projects</Text>
          <Icon name="chevron-forward" size={16} color={colors.ink3} />
        </Pressable>
      </Sheet>

      {/* New project, from the picker. */}
      <Sheet
        visible={sheetOpen && sheetMode === 'new'}
        title="New Project"
        onClose={() => setSheetOpen(false)}
        testID="new-project-sheet"
        footer={
          <>
            <PillButton
              label={`Create “${newProjectName.trim().length > 0 ? newProjectName.trim() : `Project ${store.nextProjectSeq}`}”`}
              onPress={createProjectAndClose}
              testID="create-project-button"
            />
            <View style={styles.cancelRow}>
              <TextButton label="Cancel" onPress={() => setSheetOpen(false)} />
            </View>
          </>
        }
      >
        <TextInput
          style={[styles.sheetInput, newProjectFocused && styles.sheetInputFocused]}
          placeholder="Project name"
          placeholderTextColor={colors.ink3}
          value={newProjectName}
          onChangeText={setNewProjectName}
          onFocus={() => setNewProjectFocused(true)}
          onBlur={() => setNewProjectFocused(false)}
          onSubmitEditing={createProjectAndClose}
          returnKeyType="done"
          maxLength={60}
          autoFocus
          selectionColor={colors.ink}
          cursorColor={colors.ink}
          accessibilityLabel="Project name"
          testID="new-project-input"
        />
        <Text style={styles.sheetHint}>
          Leave it blank and we’ll call it “Project {store.nextProjectSeq}”.
        </Text>
      </Sheet>
    </View>
  );
}

/** Edge-to-edge box (StyleSheet.absoluteFillObject is gone in RN 0.88). */
const fill = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;

const center = { alignItems: 'center', justifyContent: 'center' } as const;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.camera },
  pressed: { opacity: 0.72 },

  // ---- camera permission ------------------------------------------------
  permissionPane: { alignItems: 'center', justifyContent: 'center', padding: 28, gap: space.lg },
  permissionTitle: { ...text.title, color: colors.white, textAlign: 'center' },
  permissionBody: { ...text.subhead, fontWeight: '400', lineHeight: 22, color: white(0.7), textAlign: 'center' },

  // ---- layout column ----------------------------------------------------
  layer: { flex: 1 },
  // alignItems centres the guide; the hint block opts back out to full width.
  stage: { flex: 1, alignItems: 'center' },
  spacer: { flex: 1 },
  pillBlock: { height: PILL_BLOCK, paddingLeft: margin },

  // ---- context row ------------------------------------------------------
  contextRow: {
    height: 36,
    marginTop: 0,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  pill: {
    height: 36,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + 2,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.glassLine,
  },
  pillText: { ...text.subhead, fontWeight: '600', color: colors.white, maxWidth: 190 },

  // ---- framing guide ----------------------------------------------------
  corner: { position: 'absolute', width: 30, height: 30, borderColor: white(0.9) },
  cornerTopLeft: { top: 0, left: 0, borderTopWidth: 2.5, borderLeftWidth: 2.5, borderTopLeftRadius: 10 },
  cornerTopRight: { top: 0, right: 0, borderTopWidth: 2.5, borderRightWidth: 2.5, borderTopRightRadius: 10 },
  cornerBottomLeft: { bottom: 0, left: 0, borderBottomWidth: 2.5, borderLeftWidth: 2.5, borderBottomLeftRadius: 10 },
  cornerBottomRight: { bottom: 0, right: 0, borderBottomWidth: 2.5, borderRightWidth: 2.5, borderBottomRightRadius: 10 },

  hintBlock: {
    alignSelf: 'stretch',
    height: HINT_BLOCK,
    paddingHorizontal: space.xxl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  hintText: { ...text.subhead, fontWeight: '400', color: white(0.7), textAlign: 'center', maxWidth: 280 },

  // ---- toast ------------------------------------------------------------
  // Sits in the gap between the guide and the hint block, overlapping neither.
  toast: {
    position: 'absolute',
    bottom: HINT_BLOCK + space.xs,
    alignSelf: 'center',
    height: 40,
    borderRadius: 20,
    paddingHorizontal: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.ink,
  },
  toastText: { ...text.subhead, fontWeight: '600', color: colors.white },
  toastSub: { ...text.subhead, fontWeight: '400', color: white(0.7) },

  // ---- page pill --------------------------------------------------------
  pagePill: { width: 44, height: 56 },
  pagePillThumb: { width: 44, height: 56, borderRadius: radius.thumb, borderWidth: 1.5, borderColor: white(0.6) },
  pagePillBadge: {
    position: 'absolute',
    right: -8,
    bottom: -6,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  pagePillBadgeText: { fontSize: 12, fontWeight: '600', color: colors.white },

  // ---- controls ---------------------------------------------------------
  controls: { marginTop: RING_OVERHANG, flexDirection: 'row', alignItems: 'flex-start' },
  hidden: { opacity: 0 },
  controlColumn: { flex: 1, alignItems: 'center', gap: 6 },
  controlLabel: { ...text.caption, color: white(0.85) },
  controlLabelIdle: { color: white(0.4) },
  shutterRing: {
    width: 76,
    height: 76,
    marginTop: -RING_OVERHANG,
    borderRadius: 38,
    borderWidth: 3,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterIdle: { opacity: 0.35 },
  shutterDisc: { width: 62, height: 62, borderRadius: 31, backgroundColor: colors.white },
  shutterDiscPressed: { transform: [{ scale: 0.88 }] },
  center: { alignItems: 'center', justifyContent: 'center' },
  finishPress: { ...fill, ...center },
  finishIdleBorder: { borderWidth: 1, borderColor: colors.glassLine },

  // ---- page tray --------------------------------------------------------
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.35)' },
  tray: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 14,
    paddingHorizontal: space.xl,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    backgroundColor: colors.glass,
  },
  trayHeader: { height: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md },
  trayTitle: { ...text.subhead, fontWeight: '600', color: colors.white, flexShrink: 1 },
  trayScroll: { flexGrow: 0 },
  trayRow: { gap: 14, paddingVertical: 10, alignItems: 'flex-start' },
  trayCell: { width: 64 },
  trayThumb: { width: 64, height: 84, borderRadius: radius.thumb, borderWidth: 1.5, borderColor: white(0.5) },
  trayIndexBadge: {
    position: 'absolute',
    left: 4,
    bottom: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  trayIndexText: { fontSize: 11, fontWeight: '600', color: colors.white },
  trayRemove: {
    position: 'absolute',
    top: 4,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  trayMove: { marginTop: 6, flexDirection: 'row', justifyContent: 'center', gap: space.sm },
  trayMoveButton: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: white(0.14) },

  // ---- full page preview ------------------------------------------------
  previewOverlay: { ...fill, backgroundColor: 'rgba(0,0,0,0.94)', alignItems: 'center', justifyContent: 'center' },
  previewPress: { ...fill, alignItems: 'center', justifyContent: 'center' },
  previewImage: { borderRadius: radius.thumb },
  previewCaption: {
    position: 'absolute',
    bottom: 60,
    ...text.footnote,
    color: white(0.7),
  },
  previewClose: { position: 'absolute', right: space.lg },

  // ---- project picker rows (the sheet chrome lives in components/Sheet) --
  sheetRow: { height: 56, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  sheetRowName: { ...text.body, fontWeight: '500', color: colors.ink, flex: 1 },
  sheetRowMeta: { ...text.subhead, fontWeight: '400', color: colors.ink2 },
  sheetRowAction: { ...text.body, fontWeight: '600', color: colors.ink, flex: 1 },
  sheetSeparator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  sheetEmpty: { ...text.subhead, color: colors.ink2, paddingVertical: space.lg },
  cancelRow: { alignItems: 'center' },
  sheetInput: {
    ...text.title,
    color: colors.ink,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingVertical: space.sm,
    marginBottom: 20,
  },
  sheetInputFocused: { borderBottomWidth: 2, borderBottomColor: colors.ink, marginBottom: 19 },
  sheetHint: { ...text.footnote, color: colors.ink2, marginTop: space.sm },
});
