/**
 * ChatScan design system v2 — tokens and shared styles.
 *
 * Normative source: docs/design/capture-flow.md, Part B (§9 principles,
 * §10 tokens). Principles in one line each:
 *   - Content is the interface: page thumbnails are the only imagery.
 *   - No boxes on gray: screens are white; hierarchy comes from type size,
 *     weight and spacing. Hairlines only inside lists.
 *   - Monochrome: ink on white, white on black in the camera. No blue.
 *     `saved` green is used only for the "document saved" check.
 *   - Real icons only — Ionicons via components/Icon.tsx.
 *   - 4-pt grid, 20-pt side margins, consistent radii.
 */
import { StyleSheet } from 'react-native';

/** §10 colour tokens. */
export const colors = {
  /** Primary text; primary button fill. */
  ink: '#0B0B0C',
  /** Secondary text. */
  ink2: '#6E6E73',
  /** Placeholder / tertiary. */
  ink3: '#A1A1A6',
  /** Screen background. */
  surface: '#FFFFFF',
  /** Subtle fills: inputs, list groups, empty tiles. */
  surface2: '#F2F2F7',
  /** Hairline edge for white-on-white tiles; list separators. */
  line: '#E5E5EA',
  /** Viewfinder surface. */
  camera: '#000000',
  /** Controls over the camera. */
  glass: 'rgba(28,28,30,0.72)',
  /** Borders over the camera. */
  glassLine: 'rgba(255,255,255,0.28)',
  /** The saved-check only. */
  saved: '#30B450',

  white: '#FFFFFF',
  /** Inactive dots, the sheet grabber — the one neutral the spec names inline. */
  neutral: '#D1D1D6',
} as const;

/** White at an alpha — for text and borders over the camera. */
export function white(alpha: number): string {
  return `rgba(255,255,255,${alpha})`;
}

/** §10 radii. */
export const radius = {
  /** Page tile. */
  page: 10,
  /** Card / grouped list. */
  card: 16,
  /** Thumbnail. */
  thumb: 8,
  /** Button. */
  pill: 999,
  /** Sheet top corners. */
  sheet: 26,
} as const;

/** §10 control sizes. */
export const size = {
  /** Round control (circle). */
  round: 44,
  /** Pill button height. */
  button: 52,
} as const;

/** 4-pt spacing steps (§10). */
export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

/** Screen side margin. */
export const margin = 20;

/**
 * §10 type roles — size / weight, letter spacing, line height. Colour is
 * applied at the use site (ink on white, white on the camera).
 */
export const text = StyleSheet.create({
  largeTitle: { fontSize: 34, fontWeight: '700', letterSpacing: -0.5, lineHeight: 41 },
  title: { fontSize: 22, fontWeight: '700', letterSpacing: -0.3, lineHeight: 28 },
  headline: { fontSize: 17, fontWeight: '600', letterSpacing: 0, lineHeight: 22 },
  body: { fontSize: 17, fontWeight: '400', letterSpacing: 0, lineHeight: 22 },
  subhead: { fontSize: 15, fontWeight: '500', letterSpacing: 0, lineHeight: 20 },
  footnote: { fontSize: 13, fontWeight: '400', letterSpacing: 0, lineHeight: 18 },
  caption: { fontSize: 12, fontWeight: '500', letterSpacing: 0.1, lineHeight: 16 },
});

/** Elevation. `segment` is the "light shadow" under a selected segment. */
export const shadow = StyleSheet.create({
  card: {
    shadowColor: '#000000',
    shadowOpacity: 0.1,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 6,
  },
  segment: {
    shadowColor: '#000000',
    shadowOpacity: 0.1,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
});

/**
 * §10 button variants. Primary = ink fill, white 17/600 label, full-width
 * pill. Secondary = surface2 fill, ink label. Tertiary = plain ink 15/600
 * label. On camera: primary = white fill, ink label. Disabled = 30 % opacity
 * of the enabled style — never a gray fill.
 */
export const button = StyleSheet.create({
  pill: {
    height: size.button,
    borderRadius: radius.pill,
    paddingHorizontal: space.xl,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: space.sm,
  },
  label: { fontSize: 17, fontWeight: '600', letterSpacing: 0, lineHeight: 22 },
  primary: { backgroundColor: colors.ink },
  primaryLabel: { color: colors.white },
  secondary: { backgroundColor: colors.surface2 },
  secondaryLabel: { color: colors.ink },
  cameraPrimary: { backgroundColor: colors.white },
  cameraPrimaryLabel: { color: colors.ink },
  tertiary: {
    minHeight: size.round,
    paddingHorizontal: space.sm,
    paddingVertical: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  tertiaryLabel: { color: colors.ink, fontSize: 15, fontWeight: '600', lineHeight: 20 },
  /** Press-in feedback. */
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.3 },
});

/** A 44-pt round control (circle). */
export const round = StyleSheet.create({
  base: {
    width: size.round,
    height: size.round,
    borderRadius: size.round / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  surface: { backgroundColor: colors.surface2 },
  glass: { backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassLine },
  white: { backgroundColor: colors.white },
});

/**
 * Shared styles for the developer-only screens (the dev hub and the proof
 * screen). They are reached by deep link and are not part of the user-facing
 * design in Part B, so they keep their own simpler layout.
 */
export const base = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface2 },
  content: { padding: 16, gap: 12 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    padding: 12,
    gap: 8,
  },
  sectionTitle: { ...text.subhead, fontWeight: '700', color: colors.ink },
  caption: { ...text.caption, color: colors.ink2 },
  button: { ...button.pill, ...button.primary },
  buttonText: { ...button.label, ...button.primaryLabel },
});
