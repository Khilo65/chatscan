/**
 * "Document type" value row for the forms that create a project (design note
 * §24): the label at the left, the chosen type — or a quiet "None" — and a
 * chevron at the right. No box: it sits on white under the name field.
 */
import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { documentTypeLabel } from '../lib/documentTypes';
import { colors, space, text } from '../theme';
import type { DocumentType } from '../types';
import { Icon } from './Icon';

interface Props {
  value: DocumentType | null;
  onPress: () => void;
  testID?: string;
}

export function TypeRow({ value, onPress, testID }: Props): React.JSX.Element {
  const label = documentTypeLabel(value ?? undefined);
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Document type, ${label}. Change`}
      testID={testID}
    >
      <Text style={styles.label}>Document type</Text>
      <Text style={[styles.value, value === null && styles.valueNone]}>{label}</Text>
      <Icon name="chevron-forward" size={16} color={colors.ink3} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { height: 44, flexDirection: 'row', alignItems: 'center', gap: space.sm },
  pressed: { opacity: 0.6 },
  label: { ...text.body, color: colors.ink, flex: 1 },
  value: { ...text.body, fontWeight: '500', color: colors.ink },
  valueNone: { fontWeight: '400', color: colors.ink2 },
});
