/**
 * Segmented control (design system v2 §14): an iOS-style two-option switch on
 * a surface2 track; the selected segment is white with a light shadow.
 */
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, shadow, text } from '../theme';

export interface Segment<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  segments: readonly Segment<T>[];
  value: T;
  onChange: (value: T) => void;
  testID?: string;
}

export function SegmentedControl<T extends string>({
  segments,
  value,
  onChange,
  testID,
}: SegmentedControlProps<T>): React.JSX.Element {
  return (
    <View style={styles.track} testID={testID}>
      {segments.map((segment) => {
        const selected = segment.value === value;
        return (
          <Pressable
            key={segment.value}
            style={[styles.segment, selected && styles.segmentSelected]}
            onPress={() => onChange(segment.value)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={segment.label}
            testID={testID !== undefined ? `${testID}-${segment.value}` : undefined}
          >
            <Text style={[styles.label, selected && styles.labelSelected]}>{segment.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: 32,
    borderRadius: 9,
    backgroundColor: colors.surface2,
    padding: 2,
    flexDirection: 'row',
    alignSelf: 'flex-start',
  },
  segment: {
    paddingHorizontal: 14,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentSelected: { backgroundColor: colors.surface, ...shadow.segment },
  label: { ...text.footnote, fontWeight: '500', color: colors.ink2 },
  labelSelected: { fontWeight: '600', color: colors.ink },
});
