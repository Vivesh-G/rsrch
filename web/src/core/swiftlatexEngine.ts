import type { AppSettings } from './types';
import {
  isWasmLatexEngineReady,
  registerWasmLatexEngine,
  type WasmLatexEngine,
} from './workers/latex.worker';

export const DEFAULT_TEXLIVE_ENDPOINT = 'https://texlive2.swiftlatex.com/';

export interface SwiftLatexWorkerLike {
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

export interface SwiftLatexEngineOptions {
  baseUrl?: string;
  texliveEndpoint?: string;
  workerFactory?: (workerUrl: string) => SwiftLatexWorkerLike;
  initTimeoutMs?: number;
  compileTimeoutMs?: number;
}

/**
 * Direct Web Worker driver for `swiftlatexpdftex.js` + `swiftlatexpdftex.wasm`.
 * Bypasses the buggy upstream `PdfTeXEngine.js` wrapper (which hardcoded
 * `ENGINE_PATH = 'swiftlatexpdftex.js'`, lacked `onerror`, and nulled
 * `this.latexWorker` inside `setTexliveEndpoint`).
 */
export class SwiftLatexEngine implements WasmLatexEngine {
  readonly name = 'swiftlatex';
  private readonly workerUrl: string;
  private readonly texliveEndpoint: string;
  private readonly workerFactory: (url: string) => SwiftLatexWorkerLike;
  private readonly initTimeoutMs: number;
  private readonly compileTimeoutMs: number;

  private worker: SwiftLatexWorkerLike | null = null;
  private initPromise: Promise<SwiftLatexWorkerLike> | null = null;

  constructor(options: SwiftLatexEngineOptions = {}) {
    const cleanBase = (options.baseUrl || '/swiftlatex').replace(/\/+$/, '');
    this.workerUrl = `${cleanBase}/swiftlatexpdftex.js`;
    this.texliveEndpoint = (options.texliveEndpoint || DEFAULT_TEXLIVE_ENDPOINT).replace(
      /\/?$/,
      '/',
    );
    this.workerFactory = options.workerFactory ?? ((url) => new Worker(url));
    this.initTimeoutMs = options.initTimeoutMs ?? 20_000;
    this.compileTimeoutMs = options.compileTimeoutMs ?? 60_000;
  }

  private async ensureWorker(): Promise<SwiftLatexWorkerLike> {
    if (this.worker) return this.worker;
    if (!this.initPromise) {
      this.initPromise = new Promise<SwiftLatexWorkerLike>((resolve, reject) => {
        if (typeof Worker === 'undefined' && !this.workerFactory) {
          reject(new Error('Web Workers are not supported in this environment.'));
          return;
        }

        let w: SwiftLatexWorkerLike;
        try {
          w = this.workerFactory(this.workerUrl);
        } catch (err) {
          reject(
            new Error(
              `Failed to start SwiftLaTeX worker at ${this.workerUrl}: ${err instanceof Error ? err.message : String(err)}`,
            ),
          );
          return;
        }

        const timer = setTimeout(() => {
          w.terminate();
          reject(
            new Error(
              `Timed out loading SwiftLaTeX WASM worker from ${this.workerUrl}. Ensure swiftlatexpdftex.js and swiftlatexpdftex.wasm are in web/public/swiftlatex/.`,
            ),
          );
        }, this.initTimeoutMs);

        w.onmessage = (ev: MessageEvent) => {
          const data = ev.data as { result?: string } | null;
          if (data?.result === 'ok') {
            clearTimeout(timer);
            w.onmessage = null;
            w.onerror = null;
            // Configure TeX Live endpoint after worker is ready
            w.postMessage({ cmd: 'settexliveurl', url: this.texliveEndpoint });
            this.worker = w;
            resolve(w);
          } else {
            clearTimeout(timer);
            w.terminate();
            reject(new Error('SwiftLaTeX WASM engine failed to initialize.'));
          }
        };

        w.onerror = (ev: ErrorEvent) => {
          clearTimeout(timer);
          w.terminate();
          reject(
            new Error(
              `SwiftLaTeX worker error (${this.workerUrl}): ${ev.message || 'failed to load script/wasm'}`,
            ),
          );
        };
      }).catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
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
    const w = await this.ensureWorker();

    w.postMessage({ cmd: 'flushcache' });

    const createdDirs = new Set<string>();
    const ensureParentDirs = (filePath: string) => {
      const parts = filePath.split('/').slice(0, -1);
      let acc = '';
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        if (!createdDirs.has(acc)) {
          w.postMessage({ cmd: 'mkdir', url: acc });
          createdDirs.add(acc);
        }
      }
    };

    for (const [path, data] of Object.entries(params.files)) {
      if (path === params.entrypoint) continue;
      ensureParentDirs(path);
      w.postMessage({ cmd: 'writefile', url: path, src: data });
    }

    ensureParentDirs(params.entrypoint);
    w.postMessage({
      cmd: 'writefile',
      url: params.entrypoint,
      src: params.files[params.entrypoint] ?? '',
    });
    w.postMessage({ cmd: 'setmainfile', url: params.entrypoint });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.dispose();
        reject(
          new Error(
            `LaTeX compilation timed out after ${Math.round(this.compileTimeoutMs / 1000)}s (check network access to ${this.texliveEndpoint}).`,
          ),
        );
      }, this.compileTimeoutMs);

      w.onmessage = (ev: MessageEvent) => {
        const data = ev.data as {
          cmd?: string;
          result?: string;
          status?: number;
          log?: string;
          pdf?: ArrayBuffer | Uint8Array;
        } | null;
        if (!data || data.cmd !== 'compile') return;

        clearTimeout(timer);
        w.onmessage = null;
        w.onerror = null;

        let pdfBytes: Uint8Array | undefined;
        if (data.result === 'ok' && data.pdf) {
          pdfBytes =
            data.pdf instanceof Uint8Array ? data.pdf : new Uint8Array(data.pdf);
        }

        resolve({
          ok: data.result === 'ok' && Boolean(pdfBytes && pdfBytes.byteLength > 0),
          pdf: pdfBytes,
          log: data.log || '',
        });
      };

      w.onerror = (ev: ErrorEvent) => {
        clearTimeout(timer);
        this.dispose();
        reject(new Error(`SwiftLaTeX compile worker crashed: ${ev.message || 'unknown error'}`));
      };

      w.postMessage({ cmd: 'compilelatex' });
    });
  }

  dispose(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore
      }
      this.worker = null;
    }
    this.initPromise = null;
  }
}

let activeSignature: string | null = null;

export function ensureSwiftLatexEngine(
  settings: Pick<AppSettings, 'swiftlatexBaseUrl' | 'texliveEndpoint'>,
): void {
  const rawEndpoint = settings.texliveEndpoint?.trim() || DEFAULT_TEXLIVE_ENDPOINT;
  const endpoint = rawEndpoint.includes('texlive20.swiftlatex.com')
    ? DEFAULT_TEXLIVE_ENDPOINT
    : rawEndpoint;
  const sig = `${settings.swiftlatexBaseUrl}|${endpoint}`;
  if (isWasmLatexEngineReady() && activeSignature === sig) {
    return;
  }
  activeSignature = sig;
  registerWasmLatexEngine(
    new SwiftLatexEngine({
      baseUrl: settings.swiftlatexBaseUrl,
      texliveEndpoint: endpoint,
    }),
  );
}
