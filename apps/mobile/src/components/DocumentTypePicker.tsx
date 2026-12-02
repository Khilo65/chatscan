/**
 * Document-type picker (design note §24): the rows that go inside a Sheet —
 * "None" first when the type can be cleared, then one row per type, its label
 * over a quiet caption, with a check on the current one. Tapping a row reports
 * the choice; the screen that shows the sheet closes it.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DOCUMENT_TYPE_INFO } from '../lib/documentTypes';
import { colors, space, text } from '../theme';
import { DOCUMENT_TYPES, type DocumentType } from '../types';
import { Icon } from './Icon';

interface Props {
  value: DocumentType | null;
  onChange: (type: DocumentType | null) => void;
  /** Offer "None" as the first row — the type can be cleared. Default true. */
  allowNone?: boolean;
  /** testID prefix: rows are `<prefix>-none` and `<prefix>-<type>`. */
  testPrefix?: string;
}

export function DocumentTypePicker({
  value,
  onChange,
  allowNone = true,
  testPrefix = 'type',
}: Props): React.JSX.Element {
  const rows: Array<DocumentType | null> = allowNone ? [null, ...DOCUMENT_TYPES] : [...DOCUMENT_TYPES];
  return (
    <View testID={`${testPrefix}-picker`}>
      {rows.map((type, i) => {
        const label = type === null ? 'None' : DOCUMENT_TYPE_INFO[type].label;
        const caption = type === null ? 'Leave it unset' : DOCUMENT_TYPE_INFO[type].caption;
        const selected = value === type;
        return (
          <View key={type ?? 'none'}>
            <Pressable
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              onPress={() => onChange(type)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${label}. ${caption}`}
              testID={`${testPrefix}-${type ?? 'none'}`}
            >
              <View style={styles.texts}>
                <Text style={styles.label}>{label}</Text>
                <Text style={styles.caption}>{caption}</Text>
              </View>
              {selected && <Icon name="checkmark" size={20} color={colors.ink} />}
            </Pressable>
            {i < rows.length - 1 && <View style={styles.separator} />}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 60,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  pressed: { opacity: 0.6 },
  texts: { flex: 1 },
  label: { ...text.body, fontWeight: '500', color: colors.ink },
  caption: { ...text.footnote, color: colors.ink2, marginTop: 2 },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
});
