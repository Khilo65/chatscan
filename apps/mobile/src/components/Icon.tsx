/**
 * The app's only icon set: Ionicons (design system v2, §9 principle 4 —
 * "real icons only"; no unicode-character icons, no icon tiles).
 *
 * `name` is typed against Ionicons' own glyph map, so a typo is a type error
 * rather than a silent blank. Imported from the per-set entry so the other
 * icon sets stay out of the bundle.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { type StyleProp, type TextStyle } from 'react-native';
import { colors } from '../theme';

/** Every valid Ionicons name. */
export type IconName = React.ComponentProps<typeof Ionicons>['name'];

interface IconProps {
  name: IconName;
  /** Defaults to 20. */
  size?: number;
  /** Defaults to `ink`. */
  color?: string;
  style?: StyleProp<TextStyle>;
}

/**
 * Decorative by default: an icon is never its own accessibility element, so a
 * row's announcement is its label and not the icon font's private-use glyph.
 * An icon-only control names itself with `accessibilityLabel` on its Pressable.
 */
export function Icon({ name, size = 20, color = colors.ink, style }: IconProps): React.JSX.Element {
  return (
    <Ionicons
      name={name}
      size={size}
      color={color}
      style={style}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

/**
 * Loads the icon font ahead of the first paint. Ionicons renders nothing
 * until its font is loaded, so App calls this once at start.
 */
export function preloadIconFont(): Promise<unknown> {
  return Ionicons.loadFont();
}
