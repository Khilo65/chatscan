/**
 * Shared controls (design system v2, §10 buttons and shapes).
 *
 *   PillButton  — primary (ink fill / white label), secondary (surface2 fill
 *                 / ink label), or camera (white fill / ink label). Full-width
 *                 pill, height 52. Disabled = 30 % opacity, never a gray fill.
 *   TextButton  — tertiary: plain 15/600 label (ink on white, white on camera).
 *   BackButton  — the 44-pt surface2 circle with a back chevron that replaces
 *                 the native header on Projects and Document detail.
 */
import React from 'react';
import { Pressable, Text, type StyleProp, type ViewStyle } from 'react-native';
import { button, colors, round } from '../theme';
import { Icon, type IconName } from './Icon';

type PillVariant = 'primary' | 'secondary' | 'camera';

interface PillButtonProps {
  label: string;
  onPress: () => void;
  variant?: PillVariant;
  disabled?: boolean;
  /** Leading icon, 20 pt. */
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function PillButton({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  icon,
  style,
  testID,
}: PillButtonProps): React.JSX.Element {
  const fill =
    variant === 'primary' ? button.primary : variant === 'camera' ? button.cameraPrimary : button.secondary;
  const onFill = variant === 'primary' ? button.primaryLabel : button.cameraPrimaryLabel;
  const labelStyle = variant === 'secondary' ? button.secondaryLabel : onFill;
  const iconColor = variant === 'primary' ? colors.white : colors.ink;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        button.pill,
        fill,
        style,
        disabled ? button.disabled : null,
        pressed ? button.pressed : null,
      ]}
    >
      {icon !== undefined && <Icon name={icon} size={20} color={iconColor} />}
      <Text style={[button.label, labelStyle]}>{label}</Text>
    </Pressable>
  );
}

interface TextButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Trailing icon, 14 pt. */
  icon?: IconName;
  tone?: 'ink' | 'white';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function TextButton({
  label,
  onPress,
  disabled = false,
  icon,
  tone = 'ink',
  style,
  testID,
}: TextButtonProps): React.JSX.Element {
  const color = tone === 'white' ? colors.white : colors.ink;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        button.tertiary,
        style,
        disabled ? button.disabled : null,
        pressed ? button.pressed : null,
      ]}
    >
      <Text style={[button.tertiaryLabel, { color }]}>{label}</Text>
      {icon !== undefined && <Icon name={icon} size={14} color={color} />}
    </Pressable>
  );
}

export function BackButton({
  onPress,
  testID = 'back-button',
}: {
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [round.base, round.surface, pressed ? button.pressed : null]}
    >
      {/* The glyph sits ~1 pt right of centre in its box; nudge it back. */}
      <Icon name="chevron-back" size={22} color={colors.ink} style={{ marginLeft: -2 }} />
    </Pressable>
  );
}
