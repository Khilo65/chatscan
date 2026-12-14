/**
 * Onboarding (docs/design/capture-flow.md S1 + Part B §11): first launch
 * only — three lightweight cards; card 3 collects the first project's name
 * (blank auto-names "Project 1"). [Start scanning] lands in the camera with that project
 * active. The flag persists in the store, so this screen never shows again.
 * Copy discipline: document-language only.
 *
 * Design system v2: a white screen, one full-width primary button, and the only
 * illustration is a small fan of "scanned pages" built from plain Views.
 */
import React, { useRef, useState } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import {
  Dimensions,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PillButton } from '../components/Button';
import { Icon } from '../components/Icon';
import { useCaptureStore } from '../lib/store';
import { colors, margin, shadow, space, text } from '../theme';

interface Props {
  /**
   * Only `reset` is used. This is a structural type rather than the
   * 'Onboarding' route's props because the camera screen also renders
   * onboarding in place on a fresh install (see CameraScreen).
   */
  navigation: { reset(state: { index: number; routes: [{ name: 'Camera' }] }): void };
}

const CARDS = [
  { title: 'Scan anything.', body: 'Paper, forms, notes. Point, tap, done.' },
  { title: 'Your scans, your control.', body: 'Saved on your iPhone. Finished scans can sync to your iCloud Drive.' },
  {
    // Broken deliberately: at 34 pt this would otherwise wrap as "…working / on?".
    title: 'What are you\nworking on?',
    body: 'Every document you scan is organized inside a project.',
  },
] as const;

/** The "text" of an illustration page: a darker heading line, then four body lines. */
const TILE_LINES = [
  { width: '58%', height: 10, tone: colors.ink3 },
  { width: '94%', height: 7, tone: colors.neutral },
  { width: '100%', height: 7, tone: colors.line },
  { width: '88%', height: 7, tone: colors.neutral },
  { width: '46%', height: 7, tone: colors.line },
] as const;

/** Three overlapping scanned pages; card 2 adds the lock. Views only. */
function PageStack({ lock }: { lock: boolean }): React.JSX.Element {
  const page = (style: StyleProp<ViewStyle>): React.JSX.Element => (
    <View style={[styles.tile, style]}>
      {TILE_LINES.map((line, i) => (
        <View
          key={i}
          style={[styles.tileLine, { width: line.width, height: line.height, backgroundColor: line.tone }]}
        />
      ))}
    </View>
  );
  return (
    <View style={styles.stack}>
      {page(styles.tileLeft)}
      {page(styles.tileRight)}
      {page(styles.tileCenter)}
      {lock && (
        <View style={styles.lockBadge}>
          <Icon name="lock-closed" size={18} color={colors.white} />
        </View>
      )}
    </View>
  );
}

function CardPage({
  index,
  width,
  projectName,
  setProjectName,
}: {
  index: number;
  /** One screen wide, so each card pages exactly. */
  width: number;
  projectName: string;
  setProjectName: (name: string) => void;
}): React.JSX.Element {
  const card = CARDS[index];
  const [focused, setFocused] = useState(false);
  if (card === undefined) return <View style={[styles.page, { width }]} />;

  return (
    <View style={[styles.page, { width }]}>
      {index < 2 ? (
        <View style={styles.art}>
          <PageStack lock={index === 1} />
        </View>
      ) : (
        <View style={styles.artHalf} />
      )}
      <View style={styles.textBlock}>
        <Text style={styles.cardTitle}>{card.title}</Text>
        <Text style={styles.cardBody}>{card.body}</Text>
        {index === 2 && (
          <>
            <TextInput
              style={[styles.field, focused && styles.fieldFocused]}
              placeholder="Project name"
              placeholderTextColor={colors.ink3}
              selectionColor={colors.ink}
              cursorColor={colors.ink}
              value={projectName}
              onChangeText={setProjectName}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={() => Keyboard.dismiss()}
              testID="first-project-input"
            />
            <Text style={styles.fieldHint}>Leave it blank and we’ll call it “Project 1”.</Text>
            <Text style={styles.syncHint}>
              Finished scans sync to your iCloud Drive when available so Codex can find them on your Mac.
              You can turn sync off in Connect your AI.
            </Text>
          </>
        )}
      </View>
      {index === 2 && <View style={styles.artHalf} />}
    </View>
  );
}

export function OnboardingScreen({ navigation }: Props): React.JSX.Element {
  const store = useCaptureStore();
  const [index, setIndex] = useState(0);
  const [projectName, setProjectName] = useState('');
  const listRef = useRef<FlatList<number>>(null);
  const width = Dimensions.get('window').width;

  function goNext(): void {
    if (index >= 2) return;
    const next = index + 1;
    listRef.current?.scrollToIndex({ index: next, animated: true });
    setIndex(next);
  }

  function startScanning(): void {
    store.completeOnboarding(projectName);
    // The camera is the app's home from here on.
    navigation.reset({ index: 0, routes: [{ name: 'Camera' }] });
  }

  const last = index === 2;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding">
      <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
        <View style={styles.topSpace} />
        <FlatList
          ref={listRef}
          data={[0, 1, 2]}
          keyExtractor={(item) => String(item)}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          onMomentumScrollEnd={(event) =>
            setIndex(Math.max(0, Math.min(2, Math.round(event.nativeEvent.contentOffset.x / width))))
          }
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          style={styles.pager}
          renderItem={({ index: i }) => (
            <CardPage
              index={i}
              width={width}
              projectName={projectName}
              setProjectName={setProjectName}
            />
          )}
        />
        <View style={styles.footer}>
          <View style={styles.dots}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={[styles.dot, i === index && styles.dotActive]} />
            ))}
          </View>
          <View style={styles.footerButton}>
            <PillButton
              label={last ? 'Start scanning' : 'Continue'}
              onPress={last ? startScanning : goNext}
              testID={last ? 'start-scanning' : 'onboarding-continue'}
            />
          </View>
        </View>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  topSpace: { height: space.xxl },
  pager: { flex: 1 },

  // ---- one card ---------------------------------------------------------
  // Bottom padding keeps the text clear of the page dots in the footer.
  page: { alignItems: 'stretch', paddingTop: space.sm, paddingBottom: space.xxl },
  /** Centers the illustration in the upper part of the card. */
  art: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  /** Card 3 has no illustration: two half-spacers keep its text centered. */
  artHalf: { flex: 1 },
  textBlock: { paddingHorizontal: margin, gap: space.sm },
  cardTitle: { ...text.largeTitle, color: colors.ink },
  cardBody: { ...text.body, color: colors.ink2 },
  field: {
    ...text.title,
    color: colors.ink,
    marginTop: space.xl,
    paddingVertical: 10,
    marginBottom: space.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  fieldFocused: { borderBottomWidth: 2, borderBottomColor: colors.ink, marginBottom: space.md - 1 },
  fieldHint: { ...text.footnote, color: colors.ink2 },
  syncHint: { ...text.footnote, color: colors.ink2, marginTop: space.md },

  // ---- illustration -----------------------------------------------------
  stack: { width: 236, height: 232, alignItems: 'center', justifyContent: 'center' },
  tile: {
    position: 'absolute',
    width: 150,
    height: 200,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 18,
    gap: 13,
    ...shadow.card,
  },
  tileLine: { borderRadius: 3 },
  tileLeft: { transform: [{ rotate: '-8deg' }, { translateX: -40 }] },
  tileRight: { transform: [{ rotate: '8deg' }, { translateX: 40 }] },
  tileCenter: { zIndex: 1, transform: [{ translateY: -6 }] },
  lockBadge: {
    position: 'absolute',
    right: 2,
    bottom: 4,
    zIndex: 2,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.ink,
    borderWidth: 3,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // ---- footer -----------------------------------------------------------
  footer: { gap: space.xl },
  footerButton: { paddingHorizontal: margin },
  dots: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.neutral },
  dotActive: { width: 20, backgroundColor: colors.ink },
});
