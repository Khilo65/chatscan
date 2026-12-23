/**
 * ChatScan mobile: the Projects → Documents → Pages capture app
 * (docs/design/capture-flow.md). Onboarding on first launch only,
 * then CAMERA-AS-HOME — the camera is the app's home screen and never closes
 * during a capture run. Optional iCloud Drive sync; no ChatScan account.
 *
 * Deep links (used to drive the simulator run from the CLI; §6 of the
 * design note):
 *   chatscan://                    → Camera (redirects to Onboarding on
 *                                    first launch — onboarding always wins)
 *   chatscan://onboarding          → Onboarding (dev re-run)
 *   chatscan://projects            → Projects gallery
 *   chatscan://document/exam-001   → Document detail
 *   chatscan://connect-ai          → Connect your AI (agent mode explained)
 *   chatscan://proof               → enhancement proof (debug)
 *   chatscan://debug/document/exam-001
 *                                 → debug view of a document (storage id,
 *                                    validity, manifest JSON) — the only place
 *                                    developer material is shown (§15)
 *   chatscan://dev/seed?n=4        → ingest n SYNTHETIC pages via the real
 *                                    capture path into the active draft
 *   chatscan://dev/dump-manifests  → write every document's manifest for host validation
 *   chatscan://dev/reset           → wipe the store (fresh-install state)
 *
 * In Expo Go the "exp+chatscan://" prefix routes the same paths to the
 * running project; "exp://<host>:<port>" opens the project without a path
 * (normal initial-route launch).
 */
import { DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { View } from 'react-native';
import { preloadIconFont } from './components/Icon';
import { CaptureStoreProvider, useCaptureStore } from './lib/store';
import { installWifiLifecycle } from './lib/wifi';
import { CameraScreen } from './screens/CameraScreen';
import { ConnectAiScreen } from './screens/ConnectAiScreen';
import { DebugDocumentScreen } from './screens/DebugDocumentScreen';
import { DocumentDetailScreen } from './screens/DocumentDetailScreen';
import { DevDumpScreen, DevResetScreen, DevSeedScreen } from './screens/DevScreens';
import { LoadFailedScreen } from './screens/LoadFailedScreen';
import { OnboardingScreen } from './screens/OnboardingScreen';
import { ProjectsScreen } from './screens/ProjectsScreen';
import { ProofScreen } from './screens/ProofScreen';
import { colors } from './theme';

export type RootStackParamList = {
  Onboarding: undefined;
  Camera: undefined;
  Projects: undefined;
  DocumentDetail: { documentId: string };
  /** Agent mode explained (design note §19). */
  ConnectAi: { projectId: string; documentId: string } | undefined;
  /** Developer-only deep link (design note §15). */
  DebugDocument: { documentId: string };
  Proof: undefined;
  DevSeed: { n?: number } | undefined;
  DevDump: undefined;
  DevReset: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const linking = {
  // "chatscan://" — the app's own scheme (dev-client / standalone builds).
  // "exp+chatscan://" — how Expo Go routes custom deep links to the
  // currently running project (slug-derived), used to drive the simulator run.
  // "exp://127.0.0.1:8093" — Expo Go's project URL for the local Metro dev
  // server; paths arrive as "<prefix>/--/<path>" (Expo Go convention).
  prefixes: ['chatscan://', 'exp+chatscan://', 'exp://127.0.0.1:8093/--', 'exp://127.0.0.1:8093'],
  config: {
    screens: {
      Onboarding: 'onboarding',
      Camera: '',
      Projects: 'projects',
      DocumentDetail: 'document/:documentId',
      ConnectAi: 'connect-ai',
      ...(__DEV__ ? {
        DebugDocument: 'debug/document/:documentId',
        Proof: 'proof',
        DevSeed: 'dev/seed',
        DevDump: 'dev/dump-manifests',
        DevReset: 'dev/reset',
      } : {}),
    },
  },
};

/** Monochrome navigation theme (design v2 §9.3 — no blue anywhere). */
const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: colors.ink,
    background: colors.surface,
    card: colors.surface,
    text: colors.ink,
    border: colors.line,
    notification: colors.ink,
  },
};

function Navigator(): React.JSX.Element | null {
  const store = useCaptureStore();
  if (!store.hydrated) return <View style={{ flex: 1, backgroundColor: colors.surface }} />;
  // Until the saved store has been read nothing may be written: hold on this
  // notice rather than open an empty library over the user's documents.
  if (store.loadFailed) return <LoadFailedScreen onRetry={store.retryLoad} />;
  return (
    <Stack.Navigator
      initialRouteName={store.onboardingDone ? 'Camera' : 'Onboarding'}
      screenOptions={{ headerBackTitle: 'Back' }}
    >
      <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ headerShown: false }} />
      <Stack.Screen name="Camera" component={CameraScreen} options={{ headerShown: false }} />
      {/* No native header on these two: each screen draws its own back
          control and large title (design system v2 §13–§14). */}
      <Stack.Screen name="Projects" component={ProjectsScreen} options={{ headerShown: false }} />
      <Stack.Screen
        name="DocumentDetail"
        component={DocumentDetailScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen name="ConnectAi" component={ConnectAiScreen} options={{ headerShown: false }} />
      {__DEV__ && (
        <>
      <Stack.Screen
        name="DebugDocument"
        component={DebugDocumentScreen}
        options={{ headerShown: false }}
      />
      <Stack.Screen name="Proof" component={ProofScreen} options={{ title: 'Enhancement proof' }} />
      <Stack.Screen name="DevSeed" component={DevSeedScreen} options={{ title: 'Dev: seed' }} />
      <Stack.Screen name="DevDump" component={DevDumpScreen} options={{ title: 'Dev: manifests' }} />
      <Stack.Screen name="DevReset" component={DevResetScreen} options={{ title: 'Dev: reset' }} />
        </>
      )}
    </Stack.Navigator>
  );
}

export default function App(): React.JSX.Element {
  useEffect(() => installWifiLifecycle(), []);
  // Ionicons renders nothing until its font is loaded — load it before the
  // first screen paints instead of on the first icon's mount.
  useEffect(() => {
    preloadIconFont().catch((err: unknown) => console.warn('[icons] font failed to load:', err));
  }, []);

  return (
    <CaptureStoreProvider>
      <NavigationContainer linking={linking} theme={navTheme}>
        {/* The app is light-only (app.json userInterfaceStyle); the camera
            screen sets "light" for its black surface while it is on top. */}
        <StatusBar style="dark" />
        <Navigator />
      </NavigationContainer>
    </CaptureStoreProvider>
  );
}
