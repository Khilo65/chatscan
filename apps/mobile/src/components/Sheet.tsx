/**
 * Bottom sheet (design system v2 §12–§14): a white panel from the bottom with
 * 26-pt top corners, a grabber, and a 22/700 title. Tapping outside dismisses.
 *
 * Used for every sheet in the app — project picker (camera), a project's
 * documents and "New Project" (gallery), "Rename document" and "Cover page"
 * (document) — so they share one look and one behaviour.
 *
 * The sheet is drawn as an overlay inside its screen, not presented as a
 * native modal (React Native's `Modal`). A native modal that has been
 * dismissed once comes back with nothing in the accessibility tree on iOS 26 /
 * React Native 0.88 — a sheet opened a second time is blank to VoiceOver —
 * and an overlay in the screen's own tree has no such problem.
 * `accessibilityViewIsModal` keeps VoiceOver out of the screen behind it.
 * A Sheet therefore has to be the LAST child of its screen, to draw on top.
 *
 *   children  — scrolling content
 *   footer    — optional, pinned under the content (e.g. a primary button)
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, space, text } from '../theme';

interface SheetProps {
  visible: boolean;
  title: string;
  /** A quieter line under the title. */
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  testID?: string;
}

/** The slide in and out (§16: 250 ms). */
const SLIDE_MS = 250;

export function Sheet({
  visible,
  title,
  subtitle,
  onClose,
  children,
  footer,
  testID,
}: SheetProps): React.JSX.Element | null {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  // The keyboard covers the home indicator, so its inset becomes dead space
  // under the footer — drop it while the keyboard is up.
  const [keyboardUp, setKeyboardUp] = useState(false);
  // 0 = off-screen, 1 = in place: drives the panel's slide and the scrim's dim.
  const progress = useRef(new Animated.Value(0)).current;
  // Mounted while visible, and until the closing slide has finished.
  const [mounted, setMounted] = useState(visible);

  useEffect(() => {
    if (visible) setMounted(true);
  }, [visible]);

  useEffect(() => {
    if (!mounted) return;
    // Driven from JavaScript, not the native driver: when one sheet opens as
    // another closes (the project picker → New Project), a native-driven
    // slide never reached the opening sheet and it stayed off-screen.
    const animation = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: SLIDE_MS,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
    return () => animation.stop();
  }, [mounted, visible, progress]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  if (!mounted) return null;
  const bottomInset = keyboardUp ? 0 : insets.bottom;
  // The panel starts a full screen down, so it never shows before the slide.
  const slide = Animated.multiply(
    progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
    windowHeight,
  );
  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.scrim, { opacity: progress }]}
      />
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onClose}
        accessibilityLabel="Close"
        accessibilityRole="button"
      />
      <KeyboardAvoidingView style={styles.avoiding} behavior="padding" pointerEvents="box-none">
        <Animated.View
          style={[styles.panel, { paddingBottom: bottomInset + space.lg, transform: [{ translateY: slide }] }]}
          testID={testID}
        >
          <View style={styles.grabber} />
          <Text style={styles.title}>{title}</Text>
          {subtitle !== undefined && <Text style={styles.subtitle}>{subtitle}</Text>}
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
          {footer !== undefined && <View style={styles.footer}>{footer}</View>}
        </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
}

/** Full-width separator inside a sheet list. `inset` clears a leading thumbnail. */
export function SheetSeparator({ inset = 0 }: { inset?: number }): React.JSX.Element {
  return <View style={[styles.separator, { marginLeft: inset }]} />;
}

const styles = StyleSheet.create({
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  scrim: { backgroundColor: 'rgba(0,0,0,0.45)' },
  avoiding: { flex: 1, justifyContent: 'flex-end' },
  panel: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    paddingTop: space.md,
    paddingHorizontal: space.xl,
    maxHeight: '84%',
  },
  grabber: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.neutral,
    marginBottom: 14,
  },
  title: { ...text.title, color: colors.ink },
  subtitle: { ...text.subhead, fontWeight: '400', color: colors.ink2, marginTop: space.xs },
  // Shrinks to its content, and gives way first when the panel hits maxHeight.
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingTop: space.md },
  footer: { marginTop: space.lg, gap: space.md },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
});
