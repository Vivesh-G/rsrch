import { gunzipSync, strFromU8 } from 'fflate';
import { WasmTexCompiler, type WasmTexCompilerOptions } from 'wasmtex/headless';
import { mergeTexliveDependencySets, warmup, type TexliveDependencySet, type WarmupCache } from 'wasmtex/warmup';
import type { AppSettings, LatexEngineKind } from './types';
import { isWasmLatexEngineReady, registerWasmLatexEngine, type WasmLatexEngine } from './workers/latex.worker';

const MIRROR_REVISION = '2025-92e10d3241a312f0';
const DEPS_STORAGE_KEY = `rsrch-texlive-deps-${MIRROR_REVISION}`;

function loadSavedDeps(): TexliveDependencySet | undefined {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DEPS_STORAGE_KEY) : null;
    return raw ? (JSON.parse(raw) as TexliveDependencySet) : undefined;
  } catch {
    return undefined;
  }
}

function saveDeps(next: TexliveDependencySet | undefined): void {
  if (!next || typeof localStorage === 'undefined') return;
  try {
    const prev = loadSavedDeps();
    const merged = prev ? mergeTexliveDependencySets(prev, next) : next;
    localStorage.setItem(DEPS_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota errors
  }
}

export interface WasmTexCompilerLike {
  init(): Promise<void>;
  compile(): Promise<{
    success: boolean; pdf: Uint8Array | null; synctex?: Uint8Array | string | null;
    log: string; errors: Array<{ message: string; line?: number; file?: string }>;
    texliveDependencies?: TexliveDependencySet;
  }>;
  setFile?(path: string, content: string | Uint8Array): void;
  setMainFile?(path: string): void;
  loadProject?(files: Record<string, string | Uint8Array>): Promise<void>;
  dispose(): void;
}

export interface WasmTexEngineOptions {
  assetBaseUrl?: string;
  texliveUrl?: string;
  engine?: LatexEngineKind;
  persistentCache?: boolean;
  enableWarmup?: boolean;
  compilerFactory?: (opts: WasmTexCompilerOptions) => WasmTexCompilerLike;
}

export class WasmTexEngine implements WasmLatexEngine {
  readonly name: string;
  private readonly assetBaseUrl: string;
  private readonly texliveUrl?: string;
  private readonly texEngine: LatexEngineKind;
  private readonly persistentCache: boolean;
  private readonly enableWarmup: boolean;
  private readonly compilerFactory: (opts: WasmTexCompilerOptions) => WasmTexCompilerLike;

  private compiler: WasmTexCompilerLike | null = null;
  private initPromise: Promise<WasmTexCompilerLike> | null = null;
  private warmupPromise: Promise<WarmupCache | undefined> | null = null;
  private mountedPaths = new Set<string>();
  private currentMain: string | null = null;

  constructor(options: WasmTexEngineOptions = {}) {
    this.assetBaseUrl = (options.assetBaseUrl || '/').trim() || '/';
    this.texliveUrl = options.texliveUrl;
    this.texEngine = options.engine || 'pdflatex';
    this.persistentCache = options.persistentCache ?? true;
    this.enableWarmup = options.enableWarmup ?? !options.compilerFactory;
    this.compilerFactory =
      options.compilerFactory ?? ((opts) => new WasmTexCompiler(opts) as unknown as WasmTexCompilerLike);
    this.name = `wasmtex:${this.texEngine}`;
  }

  private resolveTexliveUrl(): string | undefined {
    if (this.texliveUrl) return this.texliveUrl;
    return typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
      ? `${window.location.origin}/texlive-proxy/snapshots/${MIRROR_REVISION}/2025/`
      : undefined;
  }

  private getWarmupCache(): Promise<WarmupCache | undefined> {
    if (!this.enableWarmup) return Promise.resolve(undefined);
    if (!this.warmupPromise) {
      const texliveUrl = this.resolveTexliveUrl();
      this.warmupPromise = warmup({
        texliveVersion: '2025',
        ...(texliveUrl ? { texliveUrl } : {}),
        concurrency: 6,
        dependencies: loadSavedDeps(),
      }).catch(() => undefined);
    }
    return this.warmupPromise;
  }

  /** Eagerly pre-fetch TeX Live packages in parallel and initialize the WASM worker. */
  async prewarm(): Promise<void> {
    try {
      await this.ensureCompiler('main.tex', { 'main.tex': '' });
    } catch {
      // Background prewarm failures are non-fatal; real compile() will retry & surface errors
    }
  }

  private async ensureCompiler(
    entrypoint: string,
    files: Record<string, string | Uint8Array>,
  ): Promise<WasmTexCompilerLike> {
    if (this.initPromise && !this.compiler) {
      await this.initPromise;
    }

    if (this.compiler) {
      const nextPaths = new Set(Object.keys(files));
      const hasRemoved = Array.from(this.mountedPaths).some((p) => !nextPaths.has(p));
      const mainChanged = this.currentMain !== entrypoint;

      if ((hasRemoved || mainChanged) && this.compiler.loadProject) {
        await this.compiler.loadProject(files);
        if (mainChanged) this.compiler.setMainFile?.(entrypoint);
      } else if (this.compiler.setFile && !hasRemoved && !mainChanged) {
        for (const [p, content] of Object.entries(files)) this.compiler.setFile(p, content);
      } else {
        this.dispose();
        return this.ensureCompiler(entrypoint, files);
      }
      this.mountedPaths = nextPaths;
      this.currentMain = entrypoint;
      return this.compiler;
    }

    if (!this.initPromise) {
      this.initPromise = (async () => {
        const texliveUrl = this.resolveTexliveUrl();
        const warmupCache = await this.getWarmupCache();
        const instance = this.compilerFactory({
          assetBaseUrl: this.assetBaseUrl,
          texliveVersion: '2025',
          ...(texliveUrl ? { texliveUrl } : {}),
          ...(warmupCache ? { warmupCache } : {}),
          mainFile: entrypoint,
          engine: this.texEngine,
          persistentCache: this.persistentCache,
          persistentPreambleCache: this.persistentCache,
          completionProfile: { id: 'rsrch-2025', mirrorRevision: MIRROR_REVISION },
          files,
        });
        try {
          await instance.init();
          this.compiler = instance;
          this.mountedPaths = new Set(Object.keys(files));
          this.currentMain = entrypoint;
          return instance;
        } catch (err) {
          instance.dispose();
          this.initPromise = null;
          throw err;
        }
      })();
    }
    return this.initPromise;
  }

  async compile(params: { entrypoint: string; files: Record<string, string | Uint8Array> }) {
    try {
      const compiler = await this.ensureCompiler(params.entrypoint, params.files);
      const res = await compiler.compile();
      if (res.texliveDependencies) saveDeps(res.texliveDependencies);

      const pdf = res.pdf && res.pdf.byteLength > 0 ? res.pdf : undefined;
      const synctex = typeof res.synctex === 'string'
        ? res.synctex
        : res.synctex instanceof Uint8Array && res.synctex.byteLength > 0
          ? strFromU8(res.synctex[0] === 0x1f && res.synctex[1] === 0x8b ? gunzipSync(res.synctex) : res.synctex)
          : undefined;
      const errors = res.errors ?? [];
      const stderr = errors
        .map((e) => (e.line ? `error: ${e.file || params.entrypoint}:${e.line}: ${e.message}` : `error: ${e.message}`))
        .join('\n');
      return {
        ok: Boolean(res.success && pdf && errors.length === 0),
        pdf,
        synctex,
        log: res.log || '',
        stderr,
      };
    } catch (err) {
      this.dispose();
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`WasmTex compilation failed (assetBaseUrl="${this.assetBaseUrl}"): ${msg}. Ensure engine assets are hosted under /wasmtex/2025/.`);
    }
  }

  dispose(): void {
    this.compiler?.dispose();
    this.compiler = null;
    this.initPromise = null;
    this.mountedPaths.clear();
    this.currentMain = null;
  }
}

let activeSignature: string | null = null;
let activeInstance: WasmTexEngine | null = null;

export function ensureWasmTexEngine(settings: Pick<AppSettings, 'wasmtexAssetBaseUrl' | 'latexEngine'>): void {
  const rawBase = settings.wasmtexAssetBaseUrl?.trim() || '/';
  const baseUrl = rawBase === '/wasmtex-assets/' ? '/' : rawBase;
  const engine = settings.latexEngine || 'pdflatex';
  const sig = `${baseUrl}|${engine}`;
  if (isWasmLatexEngineReady() && activeSignature === sig) return;
  activeInstance?.dispose();
  activeSignature = sig;
  activeInstance = new WasmTexEngine({ assetBaseUrl: baseUrl, engine });
  registerWasmLatexEngine(activeInstance);
}

export function prewarmLatexEngine(settings: Pick<AppSettings, 'wasmtexAssetBaseUrl' | 'latexEngine'>): void {
  ensureWasmTexEngine(settings);
  void activeInstance?.prewarm();
}
