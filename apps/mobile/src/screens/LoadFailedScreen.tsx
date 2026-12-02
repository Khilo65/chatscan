/**
 * Shown instead of the whole app when the saved store could not be read
 * (lib/store.tsx): nothing is loaded, so nothing may be written either, and
 * the app holds here until a load succeeds. Same shape as the missing-document
 * state (design note §14): icon, the line, the way out under it.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PillButton } from '../components/Button';
import { Icon } from '../components/Icon';
import { colors, margin, space, text } from '../theme';

export function LoadFailedScreen({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  return (
    <View style={styles.screen}>
      <View style={styles.body}>
        <Icon name="alert-circle-outline" size={44} color={colors.ink3} />
        <Text style={styles.title}>Couldn’t open your documents</Text>
        <Text style={styles.message}>
          ChatScan couldn’t read your saved documents, so it has changed nothing. Try again, or
          close and reopen the app.
        </Text>
      </View>
      <PillButton label="Try again" onPress={onRetry} testID="retry-load-button" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.surface,
    justifyContent: 'center',
    paddingHorizontal: space.xxl + margin,
  },
  body: { alignItems: 'center', marginBottom: space.xxl },
  title: { ...text.title, color: colors.ink, textAlign: 'center', marginTop: space.md },
  // 17/400, 26 leading — the body role at its comfortable reading measure.
  message: {
    ...text.body,
    color: colors.ink2,
    textAlign: 'center',
    lineHeight: 26,
    marginTop: space.sm,
  },
});
