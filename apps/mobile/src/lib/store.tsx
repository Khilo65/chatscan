/**
 * Local store: AsyncStorage — the smallest persistence that works. The
 * in-app structure is Projects → Documents → Pages
 * (docs/design/capture-flow.md) over the same storage primitives:
 * processed page JPEGs stay content-addressed on disk in
 * documents/pages/<blobHash>.jpg (originals in documents/pages/originals/);
 * this store tracks only manifest-shaped metadata.
 *
 * Schema v2 (key `@chatscan/capture-store/v2`, bumped from v1): projects,
 * documents (draft/finished), flat page map, onboarding flag, and the
 * active project/document so a relaunch resumes the camera exactly as
 * left. A document's `id` is the id its manifest calls `examId`: `doc-00N`
 * for documents made by this version, `exam-00N` for older ones; an id never
 * changes. v1 data migrates one-shot (§7 of the design note); if that fails
 * the store resets (pre-release fallback).
 *
 * Every persisted change is also mirrored into the synced folder — the app →
 * Mac bridge (lib/sync.ts). The AsyncStorage format is unchanged.
 *
 * A store that cannot be READ is never replaced by the empty one: nothing is
 * written — storage or folder — until a load succeeds (design note §20–21).
 *
 * No cloud, no auth.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { mirrorSyncFolder } from './sync';
import { isDocumentType } from './documentTypes';
import type { CaptureSession, DocumentType, StoredDocument, StoredPage, StoredProject } from '../types';

const STORAGE_KEY = '@chatscan/capture-store/v2';
const LEGACY_V1_KEY = '@chatscan/capture-store/v1';

interface StoreState {
  onboardingDone: boolean;
  projects: StoredProject[];
  documents: StoredDocument[];
  /** Content-addressed pages, keyed by blobHash (enhanced-variant address). */
  pages: Record<string, StoredPage>;
  /** Project the camera currently has active. */
  activeProjectId: string | null;
  /** The in-progress document (draft) the camera is filling. */
  activeDocumentId: string | null;
  /** Monotonic sequence for document ids doc-001… and auto-names "Document N". */
  nextDocumentSeq: number;
  /** Sequence for auto-named projects "Project N" when input is blank. */
  nextProjectSeq: number;
  /**
   * Identifies this saved library across launches. The synced folder records
   * it once the store first mirrors into it (lib/sync.ts): a store with
   * another id — one that lost its saved data, or was restored onto a phone
   * that kept the folder — never prunes or overwrites that folder.
   */
  storeId: string;
  session: CaptureSession;
}

/**
 * Id of a new document. Documents made by earlier versions keep `exam-00N`:
 * an id never changes, because the folder in Files is named by it.
 */
function documentIdFor(seq: number): string {
  return `doc-${String(seq).padStart(3, '0')}`;
}

function projectIdFor(seq: number): string {
  return `project-${String(seq).padStart(3, '0')}`;
}

function newSession(): CaptureSession {
  return {
    id: `capture-session-${Crypto.randomUUID()}`,
    startedAt: new Date().toISOString(),
  };
}

function initialState(): StoreState {
  return {
    onboardingDone: false,
    projects: [],
    documents: [],
    pages: {},
    activeProjectId: null,
    activeDocumentId: null,
    nextDocumentSeq: 1,
    nextProjectSeq: 1,
    storeId: Crypto.randomUUID(),
    session: newSession(),
  };
}

/** One-shot v1 → v2 migration (docs/design/capture-flow.md §7). */
function migrateV1(raw: string): StoreState {
  const v1 = JSON.parse(raw) as {
    session?: CaptureSession;
    batch?: StoredPage[];
    exams?: Array<{ id: string; createdAt: string; pages: StoredPage[] }>;
    nextExamSeq?: number;
  };
  const state = initialState();
  state.onboardingDone = true; // existing user — onboarding is first-launch-only
  state.session = v1.session ?? state.session;

  const documents: StoredDocument[] = [];
  const pages: Record<string, StoredPage> = {};
  for (const page of v1.batch ?? []) pages[page.blobHash] = page;
  (v1.exams ?? []).forEach((exam, i) => {
    for (const page of exam.pages) pages[page.blobHash] = page;
    documents.push({
      id: exam.id,
      name: `Document ${i + 1}`,
      projectId: projectIdFor(1),
      status: 'finished',
      createdAt: exam.createdAt,
      finishedAt: exam.createdAt,
      pageIds: exam.pages.map((p) => p.blobHash),
      coverPageIds: [],
    });
  });
  const draftPages = v1.batch ?? [];
  // The id v1 would have given the open batch when it was finished.
  const nextSeq = Math.max(1, v1.nextExamSeq ?? documents.length + 1);
  let draftId: string | null = null;
  if (draftPages.length > 0) {
    draftId = documentIdFor(nextSeq);
    documents.push({
      id: draftId,
      name: `Document ${documents.length + 1}`,
      projectId: projectIdFor(1),
      status: 'draft',
      createdAt: new Date().toISOString(),
      pageIds: draftPages.map((p) => p.blobHash),
      coverPageIds: [],
    });
  }

  state.pages = pages;
  state.projects = [
    {
      id: projectIdFor(1),
      name: 'My Project',
      createdAt: new Date().toISOString(),
      documentIds: documents.map((d) => d.id),
    },
  ];
  state.documents = documents;
  state.activeProjectId = projectIdFor(1);
  state.activeDocumentId = draftId;
  // The migrated draft has taken the id the open batch was going to get, so
  // new documents start after it. Otherwise finishing it creates a second
  // document under the same id, and a page captured into that one is dropped:
  // addPages finds the finished namesake first.
  state.nextDocumentSeq = draftId === null ? nextSeq : nextSeq + 1;
  state.nextProjectSeq = 2;
  console.log(
    `[store] migrated v1 → v2: ${state.projects.length} project(s), ` +
      `${documents.length} document(s), ${Object.keys(pages).length} page(s)`,
  );
  return state;
}

export interface StoreApi extends StoreState {
  hydrated: boolean;
  /**
   * The persisted store could not be read (or parsed). Nothing is written
   * then — neither to storage nor to the synced folder — because the only
   * thing to write would be the empty start state, which would replace the
   * saved documents and delete their mirrored pages over one bad read.
   */
  loadFailed: boolean;
  /** Reads the persisted store again, after `loadFailed`. */
  retryLoad(): void;
  /** Conveniences for the active camera context. */
  activeProject: StoredProject | null;
  activeDocument: StoredDocument | null;
  /**
   * Creates the project (blank → "Project N"), activates it, ensures draft.
   * `documentType` is the type its new documents start with; none when omitted.
   */
  completeOnboarding(name: string, documentType?: DocumentType | null): void;
  createProject(name: string | null, documentType?: DocumentType | null): StoredProject;
  /** Activates a project, creating its draft document if it has none. */
  setActiveProject(projectId: string): void;
  /** Ensures active project + draft exist (mount-time self-heal). */
  ensureActiveSetup(): void;
  /** Appends pages to the active draft document. */
  addPages(pages: StoredPage[]): void;
  /** Removes one page from the active draft. */
  removePage(blobHash: string): void;
  /** Reorders one page within the active draft (delta -1 | 1). */
  movePage(blobHash: string, delta: -1 | 1): void;
  /**
   * Finish flow: commits the active draft (≥1 page) as finished, creates the
   * next draft for the same project and activates it. Returns the finished
   * document, or null at 0 pages.
   */
  finishActiveDocument(): StoredDocument | null;
  /** Rename (display name only; the id is untouched). Blank → no-op. */
  renameDocument(documentId: string, name: string): void;
  /** Mark or unmark one of a document's pages as a cover page. */
  setCoverPage(documentId: string, blobHash: string, marked: boolean): void;
  /** Give a document its type, or none: `null` clears it. */
  setDocumentType(documentId: string, type: DocumentType | null): void;
  /**
   * The type a project's new documents start with (`null`: none). The
   * project's still-empty draft — the next document to be scanned — takes it
   * too; documents with pages keep theirs.
   */
  setProjectDocumentType(projectId: string, type: DocumentType | null): void;
  /** "Scan more pages": flip a finished document back to draft + activate. */
  reopenDocumentAsDraft(documentId: string): void;
  /** Pages of a document in manifest order. */
  documentPages(documentId: string): StoredPage[];
  /** Dev-only (chatscan://dev/reset): wipe the store to fresh-install state. */
  resetAll(): void;
}

/**
 * How stored values are read. A document stored by an earlier version carries no
 * cover marks: read as none. A type this app does not know (from a newer build) is
 * read as no type rather than crashing the labels.
 */
function readDocument(document: StoredDocument): StoredDocument {
  const withCovers = document.coverPageIds === undefined ? { ...document, coverPageIds: [] } : document;
  return withCovers.type !== undefined && !isDocumentType(withCovers.type) ? { ...withCovers, type: undefined } : withCovers;
}

function readProject(project: StoredProject): StoredProject {
  return project.documentType !== undefined && !isDocumentType(project.documentType)
    ? { ...project, documentType: undefined }
    : project;
}

function draftName(seq: number): string {
  return `Document ${seq}`;
}

/**
 * A project's documents as a user would count them, in creation order. The
 * camera's next draft exists before its first page; an empty draft is not a
 * document yet, so it is neither counted nor listed.
 */
export function countedDocuments(
  state: Pick<StoreState, 'documents'>,
  projectId: string,
): StoredDocument[] {
  return state.documents.filter(
    (d) => d.projectId === projectId && (d.status === 'finished' || d.pageIds.length > 0),
  );
}

/** Reuse an empty draft if one exists in the project (no zombie drafts). */
function ensureDraft(state: StoreState, projectId: string): { state: StoreState; draftId: string } {
  const existing = state.documents.find((d) => d.projectId === projectId && d.status === 'draft');
  if (existing) return { state, draftId: existing.id };
  const emptyFinished = state.documents.find(
    (d) => d.projectId === projectId && d.status === 'finished' && d.pageIds.length === 0,
  );
  if (emptyFinished) {
    const documents = state.documents.map((d) =>
      d.id === emptyFinished.id ? { ...d, status: 'draft' as const, finishedAt: undefined } : d,
    );
    return { state: { ...state, documents }, draftId: emptyFinished.id };
  }
  const seq = state.nextDocumentSeq;
  const projectType = state.projects.find((p) => p.id === projectId)?.documentType;
  const draft: StoredDocument = {
    id: documentIdFor(seq),
    // The default name counts within the project, so a new project starts at
    // "Document 1". The id is its own (global) sequence.
    name: draftName(countedDocuments(state, projectId).length + 1),
    projectId,
    status: 'draft',
    createdAt: new Date().toISOString(),
    pageIds: [],
    coverPageIds: [],
    // A document starts as its project's type; changeable on the document.
    ...(projectType !== undefined ? { type: projectType } : {}),
  };
  return {
    state: {
      ...state,
      documents: [...state.documents, draft],
      projects: state.projects.map((p) =>
        p.id === projectId ? { ...p, documentIds: [...p.documentIds, draft.id] } : p,
      ),
      nextDocumentSeq: seq + 1,
    },
    draftId: draft.id,
  };
}

const StoreContext = createContext<StoreApi | null>(null);

export function CaptureStoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<StoreState>(initialState);
  const [hydrated, setHydrated] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  // True only once a load has succeeded — the gate for both write paths.
  const loadedRef = useRef(false);
  // Set by a failed load and never cleared in this session: after a failed
  // read the storage layer reports the key as missing, so an empty read can no
  // longer be trusted to mean "fresh install".
  const failedRef = useRef(false);

  const load = useCallback(async (): Promise<void> => {
    setHydrated(false);
    setLoadFailed(false);
    loadedRef.current = false;
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoreState>;
        // Anything that is not a v2 store is a failed read, not an empty one.
        if (!Array.isArray(parsed.projects) || !Array.isArray(parsed.documents)) {
          throw new Error('persisted value is not a v2 store');
        }
        const fallback = initialState();
        setState({
          onboardingDone: parsed.onboardingDone ?? false,
          projects: parsed.projects.map(readProject),
          documents: parsed.documents.map(readDocument),
          pages: parsed.pages ?? {},
          activeProjectId: parsed.activeProjectId ?? null,
          activeDocumentId: parsed.activeDocumentId ?? null,
          nextDocumentSeq: parsed.nextDocumentSeq ?? 1,
          nextProjectSeq: parsed.nextProjectSeq ?? 1,
          storeId: parsed.storeId ?? Crypto.randomUUID(),
          session: parsed.session ?? fallback.session,
        });
      } else if (failedRef.current) {
        // Checked BEFORE the legacy key: after a failed read this "missing" is
        // not trustworthy, and a v1 snapshot left by an old migration must not
        // be resurrected over the library that grew from it.
        throw new Error('the store still reads as missing after an earlier failed read');
      } else {
        const legacy = await AsyncStorage.getItem(LEGACY_V1_KEY);
        if (legacy) {
          let migrated = initialState();
          let snapshotMigrated = false;
          try {
            migrated = migrateV1(legacy);
            snapshotMigrated = true;
          } catch (err) {
            console.warn('[store] v1 migration failed — resetting (pre-release fallback):', err);
          }
          // Saved before anything else, and directly: the migrated library must
          // never exist only in memory. A failed save is a failed load (the
          // outer catch) — nothing is then written at all.
          await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
          // One-shot: a snapshot that migrated is never migrated again over
          // the library that grew from it. One that did not is kept.
          if (snapshotMigrated) {
            await AsyncStorage.removeItem(LEGACY_V1_KEY).catch((err: unknown) => {
              console.warn('[store] failed to remove the migrated v1 store:', err);
            });
          }
          setState(migrated);
        }
      }
      loadedRef.current = true;
    } catch (err) {
      failedRef.current = true;
      console.warn('[store] failed to load persisted capture store:', err);
      setLoadFailed(true);
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!loadedRef.current) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state)).catch((err: unknown) => {
      console.warn('[store] failed to persist capture store:', err);
    });
  }, [state]);

  // Keep the synced folder equal to the store — one reconciling pass
  // per state change, each writing only what differs. Fire and forget: the
  // app never depends on the mirror, so a failure is only logged. Reconciling
  // includes pruning, so it never runs over a store that failed to load.
  useEffect(() => {
    if (!hydrated || loadFailed) return;
    mirrorSyncFolder(state).catch((err: unknown) => {
      console.warn('[store] failed to mirror the capture store into the synced folder:', err);
    });
  }, [state, hydrated, loadFailed]);

  const api = useMemo<StoreApi>(() => {
    const activeProject =
      state.projects.find((p) => p.id === state.activeProjectId) ?? state.projects[0] ?? null;
    const activeDocument =
      state.documents.find((d) => d.id === state.activeDocumentId && d.status === 'draft') ??
      state.documents.find((d) => d.status === 'draft') ??
      null;

    function createProjectAndActivate(
      s: StoreState,
      name: string | null,
      documentType: DocumentType | null,
    ): {
      state: StoreState;
      project: StoredProject;
    } {
      const trimmed = (name ?? '').trim();
      const seq = s.nextProjectSeq;
      const project: StoredProject = {
        id: projectIdFor(seq),
        name: trimmed.length > 0 ? trimmed : `Project ${seq}`,
        createdAt: new Date().toISOString(),
        documentIds: [],
        ...(documentType !== null ? { documentType } : {}),
      };
      let next: StoreState = {
        ...s,
        projects: [...s.projects, project],
        activeProjectId: project.id,
        nextProjectSeq: seq + 1,
      };
      const ensured = ensureDraft(next, project.id);
      next = { ...ensured.state, activeDocumentId: ensured.draftId };
      return { state: next, project };
    }

    return {
      ...state,
      hydrated,
      loadFailed,
      activeProject,
      activeDocument,
      retryLoad: () => void load(),
      completeOnboarding: (name, documentType = null) =>
        setState((s) => {
          const created = createProjectAndActivate(s, name, documentType);
          return { ...created.state, onboardingDone: true };
        }),
      createProject: (name, documentType = null) => {
        const created = createProjectAndActivate(state, name, documentType);
        setState(created.state);
        return created.project;
      },
      setActiveProject: (projectId) =>
        setState((s) => {
          const ensured = ensureDraft(s, projectId);
          return { ...ensured.state, activeProjectId: projectId, activeDocumentId: ensured.draftId };
        }),
      ensureActiveSetup: () =>
        setState((s) => {
          if (s.activeProjectId && s.activeDocumentId) return s;
          const withProject =
            s.projects.length > 0
              ? { ...s, activeProjectId: s.projects[0].id }
              : createProjectAndActivate(s, null, null).state;
          const ensured = ensureDraft(withProject, withProject.activeProjectId!);
          return { ...ensured.state, activeDocumentId: ensured.draftId };
        }),
      addPages: (newPages) =>
        setState((s) => {
          if (!s.activeDocumentId) return s;
          const doc = s.documents.find((d) => d.id === s.activeDocumentId);
          if (!doc || doc.status !== 'draft') return s;
          // Blobs are content-addressed and shared (the map is a cache);
          // membership lives in the document's pageIds — an identical
          // capture belongs in this document too.
          const pages = { ...s.pages };
          for (const page of newPages) pages[page.blobHash] = page;
          const appended = newPages
            .map((p) => p.blobHash)
            .filter((h) => !doc.pageIds.includes(h));
          return {
            ...s,
            pages,
            documents: s.documents.map((d) =>
              d.id === doc.id ? { ...d, pageIds: [...d.pageIds, ...appended] } : d,
            ),
          };
        }),
      removePage: (blobHash) =>
        setState((s) => {
          if (!s.activeDocumentId) return s;
          return {
            ...s,
            documents: s.documents.map((d) =>
              d.id === s.activeDocumentId
                ? { ...d, pageIds: d.pageIds.filter((h) => h !== blobHash) }
                : d,
            ),
          };
        }),
      movePage: (blobHash, delta) =>
        setState((s) => {
          if (!s.activeDocumentId) return s;
          return {
            ...s,
            documents: s.documents.map((d) => {
              if (d.id !== s.activeDocumentId) return d;
              const ids = [...d.pageIds];
              const i = ids.indexOf(blobHash);
              const j = i + delta;
              if (i < 0 || j < 0 || j >= ids.length) return d;
              [ids[i], ids[j]] = [ids[j], ids[i]];
              return { ...d, pageIds: ids };
            }),
          };
        }),
      finishActiveDocument: () => {
        if (!state.activeDocumentId) return null;
        const doc = state.documents.find((d) => d.id === state.activeDocumentId);
        if (!doc || doc.status !== 'draft' || doc.pageIds.length === 0) return null;
        let next: StoreState = {
          ...state,
          documents: state.documents.map((d) =>
            d.id === doc.id
              ? { ...d, status: 'finished' as const, finishedAt: new Date().toISOString() }
              : d,
          ),
        };
        const ensured = ensureDraft(next, doc.projectId);
        next = { ...ensured.state, activeDocumentId: ensured.draftId };
        setState(next);
        return { ...doc, status: 'finished', finishedAt: new Date().toISOString() };
      },
      renameDocument: (documentId, name) =>
        setState((s) => {
          const trimmed = name.trim();
          if (trimmed.length === 0) return s;
          return {
            ...s,
            documents: s.documents.map((d) => (d.id === documentId ? { ...d, name: trimmed } : d)),
          };
        }),
      setCoverPage: (documentId, blobHash, marked) =>
        setState((s) => ({
          ...s,
          documents: s.documents.map((d) => {
            if (d.id !== documentId) return d;
            const markedHashes = d.coverPageIds ?? [];
            const coverPageIds = marked
              ? [...new Set([...markedHashes, blobHash])]
              : markedHashes.filter((hash) => hash !== blobHash);
            return { ...d, coverPageIds };
          }),
        })),
      setDocumentType: (documentId, type) =>
        setState((s) => ({
          ...s,
          documents: s.documents.map((d) => {
            if (d.id !== documentId) return d;
            const next: StoredDocument = { ...d };
            if (type === null) delete next.type;
            else next.type = type;
            return next;
          }),
        })),
      setProjectDocumentType: (projectId, type) =>
        setState((s) => ({
          ...s,
          projects: s.projects.map((p) => {
            if (p.id !== projectId) return p;
            const next: StoredProject = { ...p };
            if (type === null) delete next.documentType;
            else next.documentType = type;
            return next;
          }),
          documents: s.documents.map((d) => {
            // The project's still-empty draft is its next document: it takes
            // the type now. Anything with pages keeps what it has.
            if (d.projectId !== projectId || d.status !== 'draft' || d.pageIds.length > 0) return d;
            const next: StoredDocument = { ...d };
            if (type === null) delete next.type;
            else next.type = type;
            return next;
          }),
        })),
      reopenDocumentAsDraft: (documentId) =>
        setState((s) => {
          const doc = s.documents.find((d) => d.id === documentId);
          if (!doc) return s;
          const next: StoreState = {
            ...s,
            documents: s.documents.map((d) =>
              d.id === documentId ? { ...d, status: 'draft' as const, finishedAt: undefined } : d,
            ),
            activeProjectId: doc.projectId,
          };
          return { ...next, activeDocumentId: documentId };
        }),
      documentPages: (documentId) => {
        const doc = state.documents.find((d) => d.id === documentId);
        if (!doc) return [];
        return doc.pageIds
          .map((hash) => state.pages[hash])
          .filter((p): p is StoredPage => p !== undefined);
      },
      resetAll: () =>
        void (async () => {
          await AsyncStorage.multiRemove([STORAGE_KEY, LEGACY_V1_KEY]).catch(() => {});
          // The same library, emptied: the synced folder stays this store's,
          // so the pass that follows withdraws everything that was mirrored.
          setState({ ...initialState(), storeId: state.storeId });
        })(),
    };
  }, [state, hydrated, loadFailed, load]);

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>;
}

export function useCaptureStore(): StoreApi {
  const api = useContext(StoreContext);
  if (!api) throw new Error('useCaptureStore must be used inside CaptureStoreProvider');
  return api;
}
