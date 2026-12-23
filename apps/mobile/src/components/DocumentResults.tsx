import AsyncStorage from '@react-native-async-storage/async-storage';
import { useIsFocused } from '@react-navigation/native';
import { requireOptionalNativeModule } from 'expo';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import React, { useEffect, useState } from 'react';
import { Alert, AppState, Text, View } from 'react-native';
import { colors, space, text } from '../theme';
import { TextButton } from './Button';
import { ListRow, listGroup } from './ListRow';


type Scope = [project: string, document: string, library: string];
const results = requireOptionalNativeModule<{
  list(...scope: Scope): Promise<string[]>;
  resolve(...args: [...Scope, string]): Promise<string>;
  preview(...args: [...Scope, string]): Promise<boolean>;
}>('ChatScanResults');

export function FirstScanInvitation({ connect }: { connect: () => void }): React.JSX.Element | null {
  const key = 'chatscan.connectHint.dismissed';
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    void AsyncStorage.getItem(key).then(value => setVisible(value === null)).catch(() => undefined);
  }, []);
  function dismiss(): void {
    setVisible(false);
    void AsyncStorage.setItem(key, 'yes').catch(() => undefined);
  }
  if (!visible) return null;
  return (
    <View style={[listGroup, { marginVertical: space.md, paddingTop: space.md }]}>
      <Text style={[text.subhead, { color: colors.ink2 }]}>Want a transcript? Connect your computer to save one beside this scan.</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <TextButton label="Connect your AI" onPress={() => { dismiss(); connect(); }} />
        <TextButton label="Dismiss" onPress={dismiss} />
      </View>
    </View>
  );
}

export interface TextResult { path: string; content: string; share: () => void }

export function DocumentResults({ scope, invite, connect, showText }: {
  scope: Scope; invite: boolean; connect: () => void; showText: (result: TextResult) => void;
}): React.JSX.Element | null {
  const [project, document, library] = scope;
  const focused = useIsFocused();
  const [paths, setPaths] = useState<string[]>([]);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!focused || !results) return;
    let stopped = false;
    let pending = false;
    async function refresh(): Promise<void> {
      if (stopped || pending || !results || AppState.currentState !== 'active') return;
      pending = true;
      try {
        const next = await results.list(project, document, library);
        if (!stopped) setPaths(old => old.length === next.length && old.every((v, i) => next[i] === v) ? old : next);
      } catch {
        // The first local export may still be preparing its folder.
      } finally {
        pending = false;
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    const listener = AppState.addEventListener('change', () => void refresh());
    return () => { stopped = true; clearInterval(timer); listener.remove(); };
  }, [project, document, library, focused]);

  async function open(path: string, share = false): Promise<void> {
    if (!results) return;
    try {
      const uri = await results.resolve(...scope, path);
      if (!share) {
        const file = new File(uri);
        if (/\.(md|txt|json|csv)$/i.test(path) && file.size <= 512 * 1024) {
          showText({ path, content: await file.text(), share: () => void open(path, true) });
          return;
        }
        if (await results.preview(...scope, path)) return;
      }
      await Sharing.shareAsync(uri, { dialogTitle: path });
    } catch {
      Alert.alert('File unavailable', 'Check that the file is still on this iPhone and try again.');
    }
  }

  const only = paths.length === 1 ? paths[0] : undefined;
  return (
    <>
      {paths.length === 0 ? (invite && <FirstScanInvitation connect={connect} />) : (
        <View style={[listGroup, { marginVertical: space.md }]}>
          <ListRow label={only ?? `Files (${paths.length})`} icon={only ? 'document-text-outline' : 'folder-outline'}
            meta={only ? 'Open' : expanded ? 'Hide' : 'Show'} last={!!only || !expanded}
            onPress={() => only ? void open(only) : setExpanded(!expanded)} testID="document-files" />
          {!only && expanded && paths.map((path, i) => (
            <ListRow key={path} label={path} icon="document-text-outline" onPress={() => void open(path)} last={i === paths.length - 1} />
          ))}
        </View>
      )}
    </>
  );
}
