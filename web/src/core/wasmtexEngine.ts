import { WasmTexCompiler, type WasmTexCompilerOptions } from 'wasmtex/headless';
import type { AppSettings, LatexEngineKind } from './types';
import {
  isWasmLatexEngineReady,
  registerWasmLatexEngine,
  type WasmLatexEngine,
} from './workers/latex.worker';

export interface WasmTexCompilerLike {
  init(): Promise<void>;
  compile(): Promise<{
    success: boolean;
    pdf: Uint8Array | null;
    synctex?: Uint8Array | string | null;
    log: string;
    errors: Array<{ message: string; line?: number; file?: string }>;
  }>;
  dispose(): void;
}

export interface WasmTexEngineOptions {
  assetBaseUrl?: string;
  engine?: LatexEngineKind;
  compilerFactory?: (opts: WasmTexCompilerOptions) => WasmTexCompilerLike;
}

/**
 * Adapter wrapping `corca-ai/wasmtex` (`wasmtex/headless`) into our pluggable
 * `WasmLatexEngine` interface, supporting pdfLaTeX, XeLaTeX, LuaLaTeX,
 * built-in IndexedDB TeX Live caching, virtual workspace assets, and SyncTeX.
 */
export class WasmTexEngine implements WasmLatexEngine {
  readonly name: string;
  private readonly assetBaseUrl: string;
  private readonly texEngine: LatexEngineKind;
  private readonly compilerFactory: (opts: WasmTexCompilerOptions) => WasmTexCompilerLike;

  constructor(options: WasmTexEngineOptions = {}) {
    this.assetBaseUrl = (options.assetBaseUrl || '/').trim() || '/';
    this.texEngine = options.engine || 'pdflatex';
    this.compilerFactory =
      options.compilerFactory ?? ((opts) => new WasmTexCompiler(opts) as unknown as WasmTexCompilerLike);
    this.name = `wasmtex:${this.texEngine}`;
  }

  async compile(params: {
    entrypoint: string;
    files: Record<string, string | Uint8Array>;
  }): Promise<{
    ok: boolean;
    pdf?: Uint8Array;
    synctex?: string;
    log?: string;
    stderr?: string;
  }> {
    const texliveUrl =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
        ? `${window.location.origin}/texlive-proxy/snapshots/2025-92e10d3241a312f0/2025/`
        : undefined;

    const compiler = this.compilerFactory({
      assetBaseUrl: this.assetBaseUrl,
      texliveVersion: '2025',
      ...(texliveUrl ? { texliveUrl } : {}),
      mainFile: params.entrypoint,
      engine: this.texEngine,
      persistentCache: true,
      files: params.files,
    });

    try {
      await compiler.init();
      const res = await compiler.compile();

      const pdfBytes = res.pdf && res.pdf.byteLength > 0 ? res.pdf : undefined;
      let synctexText: string | undefined;
      if (typeof res.synctex === 'string') {
        synctexText = res.synctex;
      } else if (res.synctex instanceof Uint8Array && res.synctex.byteLength > 0) {
        synctexText = new TextDecoder().decode(res.synctex);
      }

      const stderr = (res.errors ?? [])
        .map((e) =>
          e.line
            ? `error: ${e.file || params.entrypoint}:${e.line}: ${e.message}`
            : `error: ${e.message}`,
        )
        .join('\n');

      return {
        ok: Boolean(res.success && pdfBytes),
        pdf: pdfBytes,
        synctex: synctexText,
        log: res.log || '',
        stderr,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(
        `WasmTex compilation failed (assetBaseUrl="${this.assetBaseUrl}"): ${msg}. Ensure engine assets are hosted under /wasmtex/2025/ (see https://github.com/corca-ai/wasmtex/blob/main/docs/assets.md).`,
      );
    } finally {
      compiler.dispose();
    }
  }
}

let activeSignature: string | null = null;

export function ensureWasmTexEngine(
  settings: Pick<AppSettings, 'wasmtexAssetBaseUrl' | 'latexEngine'>,
): void {
  const rawBase = settings.wasmtexAssetBaseUrl?.trim() || '/';
  // Migrate old bofeizhu default if still saved in IndexedDB
  const baseUrl = rawBase === '/wasmtex-assets/' ? '/' : rawBase;
  const engine = settings.latexEngine || 'pdflatex';
  const sig = `${baseUrl}|${engine}`;
  if (isWasmLatexEngineReady() && activeSignature === sig) {
    return;
  }
  activeSignature = sig;
  registerWasmLatexEngine(new WasmTexEngine({ assetBaseUrl: baseUrl, engine }));
}
