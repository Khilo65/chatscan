import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import * as path from 'node:path';

import { CoreError, loadManifest, readPageImage, refuseLinks, safeJoin } from './core.js';
import { DEFAULT_VIEWS, renderViews, type Region, type ViewName } from './image-views.js';
import { adjustmentsSchema, type Adjustment } from './image-recipe.js';
import { READING_POLICY } from './reading-policy.js';

type RenderedViews = ReturnType<typeof renderViews>;
export type Renderer = (data: Uint8Array, views: readonly ViewName[], region?: Region, adjustments?: readonly Adjustment[]) => Promise<RenderedViews>;
const FORMAT = 'chatscan-page-views-v1';
const RECIPE = 'chatscan-page-views-v3-png';
const SAVED_FORMAT = 'chatscan-saved-page-view-v1';

type PageStatus = 'queued' | 'ready' | 'waiting-for-sync' | 'failed' | 'cover-hidden';
type Page = { index: number; blobHash: string; source: string; agentFolder: string; status: PageStatus };
type Workspace = {
  library: string;
  project: string;
  document: string;
  folder: string;
  agentFolder: string;
  indexFile: string;
  revision: string;
  pages: Page[];
  running: boolean;
};

type Task = {
  work: () => Promise<RenderedViews>;
  resolve: (value: RenderedViews) => void;
  reject: (error: unknown) => void;
};

function checksum(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function viewFile(hash: string, view: ViewName): string {
  return `processing/generated/${hash}/${RECIPE}/${view}.png`;
}

async function mkdirChecked(root: string, dir: string): Promise<void> {
  await refuseLinks(root, dir);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await refuseLinks(root, dir);
}

async function readChecked(root: string, file: string): Promise<Buffer> {
  await refuseLinks(root, file);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = await handle.stat();
    if (!stats.isFile() || stats.size > 20 * 1024 * 1024) {
      throw new CoreError('bad-path', 'workspace file is not a usable regular file');
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

async function publish(root: string, file: string, data: string | Uint8Array, replace = true): Promise<void> {
  await refuseLinks(root, file);
  const temporary = path.join(path.dirname(file), `.chatscan-${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, data, { mode: 0o600, flag: 'wx' });
    await refuseLinks(root, file);
    if (replace) await fs.rename(temporary, file);
    else await fs.link(temporary, file); // Atomic no-clobber publication for agent-managed views.
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

async function optionalRead(root: string, file: string): Promise<Buffer | undefined> {
  try {
    return await readChecked(root, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function collision(): CoreError {
  return new CoreError('bad-path', 'saved view destination contains an unrecognized, incomplete or modified file; existing files were preserved');
}

async function publishExclusive(root: string, file: string, data: string | Uint8Array): Promise<void> {
  try {
    await publish(root, file, data, false);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    // Another identical request may have published after our initial check.
    if (!(await readChecked(root, file)).equals(Buffer.from(data))) throw collision();
  }
}

async function usableIndex(root: string, file: string): Promise<void> {
  try {
    const raw: unknown = JSON.parse((await readChecked(root, file)).toString('utf8'));
    if (typeof raw !== 'object' || raw === null || !('format' in raw) || raw.format !== FORMAT) {
      throw new CoreError('bad-path', 'processing/index.json is not a ChatScan view index');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function snapshot(state: Workspace) {
  return {
    format: FORMAT,
    readingPolicy: READING_POLICY,
    project: state.project,
    document: state.document,
    pages: state.pages.map((page) => ({
      ...page,
      views: page.status === 'ready'
        ? DEFAULT_VIEWS.map((view) => ({ view, file: viewFile(page.blobHash, view) }))
        : [],
    })),
  };
}

export class DocumentWorkspaces {
  readonly #documents = new Map<string, Workspace>();
  readonly #interactive: Task[] = [];
  readonly #background: Task[] = [];
  readonly #saves = new Map<string, Promise<unknown>>();
  #busy = false;

  constructor(readonly render: Renderer = async (data, views, region, adjustments) => renderViews(data, views, region, adjustments)) {}

  #schedule(data: Uint8Array, views: readonly ViewName[], region?: Region, interactive = false, adjustments?: readonly Adjustment[]) {
    const queue = interactive ? this.#interactive : this.#background;
    if (queue.length >= 16) throw new CoreError('internal-error', 'image renderer is busy; retry shortly');
    return new Promise<RenderedViews>((resolve, reject) => {
      queue.push({ work: () => this.render(data, views, region, adjustments), resolve, reject });
      this.#pump();
    });
  }

  #pump(): void {
    if (this.#busy) return;
    const next = this.#interactive.shift() ?? this.#background.shift();
    if (!next) return;
    this.#busy = true;
    void Promise.resolve().then(next.work).then(next.resolve, next.reject).finally(() => {
      this.#busy = false;
      this.#pump();
    });
  }

  async open(library: string, project: string, document: string) {
    const { manifest, coverPages, documentFolder: folder } = await loadManifest(library, project, document);
    const canonical = [...manifest.pages].sort((a, b) => a.index - b.index);
    const revision = checksum(Buffer.from(JSON.stringify({ pages: canonical, coverPages })));
    const indexFile = safeJoin(folder, 'processing', 'index.json');
    const agentFolder = safeJoin(folder, 'processing', 'agent');
    const existing = this.#documents.get(folder);

    if (existing?.revision === revision) {
      await refuseLinks(library, agentFolder);
      await usableIndex(library, indexFile);
      if (!existing.running && existing.pages.some((page) => page.status === 'waiting-for-sync' || page.status === 'failed')) {
        this.#start(existing);
      }
      return { ...snapshot(existing), documentFolder: folder, indexFile, agentFolder };
    }

    await usableIndex(library, indexFile);
    await mkdirChecked(library, agentFolder);
    const current = this.#documents.get(folder);
    if (current?.revision === revision) {
      return { ...snapshot(current), documentFolder: folder, indexFile, agentFolder };
    }
    const pages = canonical.map<Page>(({ index, blobHash }) => ({
      index,
      blobHash,
      source: `pages/${blobHash}.jpg`,
      agentFolder: `processing/agent/${blobHash}`,
      status: coverPages.includes(index) ? 'cover-hidden' : 'queued',
    }));
    const state: Workspace = {
      library, project, document, folder, agentFolder, indexFile, revision, pages, running: true,
    };
    this.#documents.set(folder, state);
    try {
      await publish(library, indexFile, JSON.stringify(snapshot(state), null, 2) + '\n');
    } catch (error) {
      if (this.#documents.get(folder) === state) this.#documents.delete(folder);
      throw error;
    }
    this.#start(state);
    return { ...snapshot(state), documentFolder: folder, indexFile, agentFolder };
  }

  #start(state: Workspace): void {
    state.running = true;
    void this.#prepare(state).catch(() => {
      for (const page of state.pages) {
        if (page.status === 'queued') page.status = 'failed';
      }
    }).finally(() => {
      state.running = false;
    });
  }

  async #prepare(state: Workspace): Promise<void> {
    for (const page of state.pages) {
      if (this.#documents.get(state.folder) !== state) break;
      if (page.status === 'cover-hidden' || page.status === 'ready') continue;
      try {
        const source = await this.#source(state.library, state.project, state.document, page.index, page.blobHash);
        const files = DEFAULT_VIEWS.map((view) => safeJoin(state.folder, viewFile(page.blobHash, view)));
        const ready = await Promise.all(files.map(async (file) => {
          await refuseLinks(state.library, file);
          try {
            return (await fs.stat(file)).isFile();
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
            throw error;
          }
        }));
        if (!ready.every(Boolean)) {
          const rendered = await this.#schedule(source.data, DEFAULT_VIEWS);
          if (this.#documents.get(state.folder) !== state) break;
          // Pin the page again after the worker has run. A reordered, removed or
          // newly protected page must not publish from an obsolete snapshot.
          const { manifest, coverPages } = await loadManifest(state.library, state.project, state.document);
          if (coverPages.includes(page.index) || !manifest.pages.some((p) => p.index === page.index && p.blobHash === page.blobHash)) {
            throw new CoreError('manifest-invalid', 'source page changed during preparation');
          }
          await mkdirChecked(state.library, path.dirname(files[0]!));
          for (const image of rendered) {
            await publish(state.library, safeJoin(state.folder, viewFile(page.blobHash, image.view)), image.data);
          }
        }
        page.status = 'ready';
      } catch (error) {
        page.status = error instanceof CoreError && error.code === 'not-found' ? 'waiting-for-sync' : 'failed';
      }
      if (this.#documents.get(state.folder) === state) {
        await publish(state.library, state.indexFile, JSON.stringify(snapshot(state), null, 2) + '\n');
      }
    }
  }

  async #source(library: string, project: string, document: string, index: number, hash: string, includeCover = false) {
    const source = await readPageImage(library, project, document, index, { includeCover });
    if (source.blobHash !== hash || checksum(source.data) !== hash) {
      throw new CoreError('manifest-invalid', 'source page changed; reload the document manifest');
    }
    return source;
  }

  async views(
    library: string, project: string, document: string, index: number, hash: string,
    views: readonly ViewName[], region?: Region, includeCover = false, adjustments?: readonly Adjustment[],
  ): Promise<RenderedViews> {
    const source = await this.#source(library, project, document, index, hash, includeCover);
    const rendered = await this.#schedule(source.data, views, region, true, adjustments);
    const { manifest, coverPages } = await loadManifest(library, project, document);
    if (coverPages.includes(index) && !includeCover) throw new CoreError('cover-hidden', 'page is a cover');
    if (!manifest.pages.some((page) => page.index === index && page.blobHash === hash)) {
      throw new CoreError('manifest-invalid', 'source page changed; reload the document manifest');
    }
    return rendered;
  }

  async save(
    library: string, project: string, document: string, index: number, hash: string,
    view: ViewName, region?: Region, includeCover = false, adjustments?: readonly Adjustment[],
  ) {
    // Reconstruct the objects so caller property order cannot change the path.
    const sourceRegion = region
      ? { x: region.x, y: region.y, width: region.width, height: region.height }
      : { x: 0, y: 0, width: 1, height: 1 };
    const steps = adjustments === undefined ? undefined : adjustmentsSchema.parse(adjustments);
    const request = {
      format: SAVED_FORMAT, rendererVersion: RECIPE, pixelRecipeVersion: 'chatscan-pixels-v1',
      outputEncoding: view === 'original' && sourceRegion.x === 0 && sourceRegion.y === 0 &&
        sourceRegion.width === 1 && sourceRegion.height === 1 && steps === undefined
        ? 'jpeg-source-pass-through' : 'png-lossless-rgba8-filter0-zlib6-v1',
      project, document, index, blobHash: hash, view, sourceRegion, adjustments: steps ?? [],
    };
    const digest = checksum(Buffer.from(JSON.stringify(request)));
    const { documentFolder } = await loadManifest(library, project, document);
    const folder = safeJoin(documentFolder, 'processing', 'agent', hash);
    const imageFile = safeJoin(folder, digest + (request.outputEncoding === 'jpeg-source-pass-through' ? '.jpg' : '.png'));
    const recipeFile = safeJoin(folder, digest + '.json');
    const sourceFile = safeJoin(documentFolder, 'pages', hash + '.jpg');

    const persist = async () => {
      const rendered = await this.views(library, project, document, index, hash, [view], sourceRegion, includeCover, steps);
      const image = rendered[0]!;
      const imageHash = checksum(image.data);
      const provenance = {
        ...request, recipeDigest: digest, source: `pages/${hash}.jpg`, mimeType: image.mimeType,
        imageHash, width: image.width, height: image.height,
        recipe: image.recipe ?? { version: 'chatscan-pixels-v1', steps: [] },
        ...(image.sourcePixels ? { sourcePixels: image.sourcePixels } : {}),
      };
      const metadata = JSON.stringify(provenance, null, 2) + '\n';
      // Re-pin the source after rendering and before touching managed outputs.
      await this.#source(library, project, document, index, hash, includeCover);
      await refuseLinks(library, folder);
      const [existingImage, existingRecipe] = await Promise.all([
        optionalRead(library, imageFile), optionalRead(library, recipeFile),
      ]);
      if (existingImage !== undefined || existingRecipe !== undefined) {
        // Exact known-format metadata and content hashes establish ownership.
        // Even our own committed files are reused, never overwritten.
        if (existingImage === undefined || existingRecipe?.toString('utf8') !== metadata || checksum(existingImage) !== imageHash) {
          throw collision();
        }
      } else {
        await mkdirChecked(library, folder);
        await publishExclusive(library, imageFile, image.data);
        // JSON is the commit marker; an interrupted, incomplete pair is never reused.
        await publishExclusive(library, recipeFile, metadata);
      }
      return { ...provenance, sourceFile, imageFile, recipeFile };
    };

    // Serialize the same destination across calls. Each caller still performs
    // its own source/cover checks; includeCover authorization is never shared.
    const previous = this.#saves.get(imageFile);
    const pending = (previous ?? Promise.resolve()).catch(() => {}).then(persist);
    this.#saves.set(imageFile, pending);
    try {
      return await pending;
    } finally {
      if (this.#saves.get(imageFile) === pending) this.#saves.delete(imageFile);
    }
  }
}
