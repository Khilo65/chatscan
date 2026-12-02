/**
 * Grouped list (design system v2 §14): rows on a surface2 group — a 20-pt
 * icon, a 17-pt label, an optional quiet meta line at the right, and hairline
 * separators aligned under the label. No borders, no icons in coloured tiles.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius, space, text } from '../theme';
import { Icon, type IconName } from './Icon';

interface ListRowProps {
  icon: IconName;
  label: string;
  /** Quiet right-aligned text (e.g. "Coming soon"). */
  meta?: string;
  /** Omit for a row that performs no action. */
  onPress?: () => void;
  disabled?: boolean;
  /** Suppress the separator under the last row of a group. */
  last?: boolean;
  testID?: string;
}

export function ListRow({
  icon,
  label,
  meta,
  onPress,
  disabled = false,
  last = false,
  testID,
}: ListRowProps): React.JSX.Element {
  const inactive = disabled || onPress === undefined;
  return (
    <>
      <Pressable
        style={({ pressed }) => [styles.row, pressed && !inactive ? styles.pressed : null]}
        onPress={onPress}
        disabled={inactive}
        accessibilityRole="button"
        accessibilityState={{ disabled: inactive }}
        testID={testID}
      >
        <Icon name={icon} size={20} color={inactive ? colors.ink3 : colors.ink} />
        <Text style={[styles.label, inactive && styles.labelInactive]} numberOfLines={1}>
          {label}
        </Text>
        {meta !== undefined && (
          <Text style={styles.meta} numberOfLines={1}>
            {meta}
          </Text>
        )}
      </Pressable>
      {!last && <View style={styles.separator} />}
    </>
  );
}

/** The group a set of rows sits in. */
export const listGroup: StyleProp<ViewStyle> = {
  backgroundColor: colors.surface2,
  borderRadius: radius.card,
  paddingHorizontal: space.lg,
};

const styles = StyleSheet.create({
  row: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  pressed: { opacity: 0.6 },
  label: { ...text.body, color: colors.ink, flex: 1 },
  labelInactive: { color: colors.ink2 },
  meta: { ...text.subhead, fontWeight: '400', color: colors.ink3 },
  // Aligned with the start of the label: group padding + icon width + gap.
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginLeft: space.lg + 20 + space.md },
});
