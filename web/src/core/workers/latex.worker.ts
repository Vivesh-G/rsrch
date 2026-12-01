import { parseDiagnostics } from '../diagnostics';
import type { BuildResult } from '../types';

export interface LatexCompileRequest {
  id: string;
  docId: string;
  entrypoint: string;
  source: string;
  assets: Array<{ path: string; data: Uint8Array }>;
  timeoutMs?: number;
}

export interface LatexCompileResponse {
  id: string;
  result: BuildResult;
}

/**
 * Pluggable WASM TeX compiler engine interface (e.g., `corca-ai/wasmtex`
 * `wasmtex/headless` or `texlyre-busytex`).
 */
export interface WasmLatexEngine {
  name: string;
  compile(params: {
    entrypoint: string;
    files: Record<string, string | Uint8Array>;
  }): Promise<{
    ok: boolean;
    pdf?: Uint8Array;
    synctex?: string;
    log?: string;
    stderr?: string;
  }>;
}

let activeEngine: WasmLatexEngine | null = null;
const buildCache = new Map<string, BuildResult>();
const MAX_CACHE_ENTRIES = 3;
const MAX_LOG_CHARS = 32_768;

export function registerWasmLatexEngine(engine: WasmLatexEngine | null): void {
  activeEngine = engine;
  buildCache.clear();
}

export function isWasmLatexEngineReady(): boolean {
  return activeEngine !== null;
}

/**
 * Compute a deterministic content + assets fingerprint so modifying
 * `references.bib`, figures, or `.sty` files always invalidates the cache.
 */
export async function computeBuildKey(
  entrypoint: string,
  source: string,
  assets: Array<{ path: string; data: Uint8Array }>,
): Promise<string> {
  const encoder = new TextEncoder();
  const sortedAssets = [...assets].sort((a, b) => a.path.localeCompare(b.path));

  const chunks: Uint8Array[] = [
    encoder.encode(`entry:${entrypoint}\0`),
    encoder.encode(`src:${source}\0`),
  ];

  for (const asset of sortedAssets) {
    chunks.push(encoder.encode(`asset:${asset.path}:${asset.data.byteLength}\0`));
    chunks.push(asset.data);
    chunks.push(new Uint8Array([0]));
  }

  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuf = await crypto.subtle.digest('SHA-256', combined);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Deterministic FNV-1a fallback if SubtleCrypto is unavailable
  let h = 2166136261;
  for (let i = 0; i < combined.length; i++) {
    h ^= combined[i];
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}`;
}

export async function compileLatexInMemory(
  req: Omit<LatexCompileRequest, 'id'>,
): Promise<BuildResult> {
  const start = performance.now();
  const buildId = await computeBuildKey(req.entrypoint, req.source, req.assets);

  const cached = buildCache.get(buildId);
  if (cached) {
    // Refresh LRU order
    buildCache.delete(buildId);
    buildCache.set(buildId, cached);
    return {
      ...cached,
      cached: true,
      durationMs: Math.round(performance.now() - start),
    };
  }

  if (!activeEngine) {
    return {
      buildId,
      cached: false,
      status: 'unavailable',
      durationMs: Math.round(performance.now() - start),
      diagnostics: [
        {
          severity: 'error',
          message:
            'WASM LaTeX engine not loaded yet. Mount wasmtex/headless or texlyre-busytex via registerWasmLatexEngine().',
          source: 'wasmtex',
        },
      ],
    };
  }

  // Mount workspace assets FIRST, then write entrypoint so an asset cannot overwrite it
  const files: Record<string, string | Uint8Array> = {};
  for (const asset of req.assets) {
    files[asset.path] = asset.data;
  }
  files[req.entrypoint] = req.source;

  try {
    const out = await activeEngine.compile({ entrypoint: req.entrypoint, files });
    const diagnostics = parseDiagnostics(out.stderr ?? '', out.log ?? '', activeEngine.name);
    const trimmedLog =
      out.log && out.log.length > MAX_LOG_CHARS
        ? out.log.slice(-MAX_LOG_CHARS)
        : out.log;
    const result: BuildResult = {
      buildId,
      cached: false,
      status: out.ok && out.pdf ? 'success' : 'error',
      durationMs: Math.round(performance.now() - start),
      diagnostics,
      pdfBytes: out.pdf,
      synctexRaw: out.synctex,
      log: trimmedLog,
    };

    if (result.status === 'success') {
      buildCache.set(buildId, result);
      if (buildCache.size > MAX_CACHE_ENTRIES) {
        const oldestKey = buildCache.keys().next().value;
        if (oldestKey) buildCache.delete(oldestKey);
      }
    }

    return result;
  } catch (err) {
    return {
      buildId,
      cached: false,
      status: 'error',
      durationMs: Math.round(performance.now() - start),
      diagnostics: [
        {
          severity: 'error',
          message: err instanceof Error ? err.message : 'LaTeX compilation failed',
          source: activeEngine.name,
        },
      ],
    };
  }
}

// Web Worker message handler
const workerScope = typeof self !== 'undefined' && typeof window === 'undefined'
  ? (self as unknown as DedicatedWorkerGlobalScope)
  : null;

if (workerScope) {
  workerScope.onmessage = async (event: MessageEvent<LatexCompileRequest>) => {
    const { id, ...rest } = event.data;
    const result = await compileLatexInMemory(rest);
    const reply: LatexCompileResponse = { id, result };
    workerScope.postMessage(reply);
  };
}
