import { parseDiagnostics } from '../diagnostics';
import type { BuildResult } from '../types';

export interface LatexCompileRequest {
  docId: string; entrypoint: string; source: string;
  assets: Array<{ path: string; data: Uint8Array }>;
}

export interface WasmLatexEngine {
  name: string;
  compile(params: { entrypoint: string; files: Record<string, string | Uint8Array> }): Promise<{
    ok: boolean; pdf?: Uint8Array; synctex?: string; log?: string; stderr?: string;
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

export const isWasmLatexEngineReady = (): boolean => activeEngine !== null;

export async function computeBuildKey(
  entrypoint: string, source: string, assets: Array<{ path: string; data: Uint8Array }>,
): Promise<string> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [enc.encode(`entry:${entrypoint}\0src:${source}\0`)];
  for (const a of [...assets].sort((x, y) => x.path.localeCompare(y.path))) {
    chunks.push(enc.encode(`asset:${a.path}:${a.data.byteLength}\0`), a.data, new Uint8Array([0]));
  }
  const combined = new Uint8Array(chunks.reduce((s, c) => s + c.byteLength, 0));
  let off = 0;
  for (const c of chunks) { combined.set(c, off); off += c.byteLength; }

  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', combined);
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261;
  for (let i = 0; i < combined.length; i++) h = Math.imul(h ^ combined[i], 16777619);
  return `fnv_${(h >>> 0).toString(16)}`;
}

export async function compileLatexInMemory(req: LatexCompileRequest): Promise<BuildResult> {
  const start = performance.now();
  const buildId = await computeBuildKey(req.entrypoint, req.source, req.assets);

  const cached = buildCache.get(buildId);
  if (cached) {
    buildCache.delete(buildId);
    buildCache.set(buildId, cached);
    return { ...cached, cached: true, durationMs: Math.round(performance.now() - start) };
  }

  if (!activeEngine) {
    return {
      buildId, cached: false, status: 'unavailable', durationMs: Math.round(performance.now() - start),
      diagnostics: [{ severity: 'error', message: 'WASM LaTeX engine not loaded yet.', source: 'wasmtex' }],
    };
  }

  const files: Record<string, string | Uint8Array> = {};
  for (const a of req.assets) files[a.path] = a.data;
  files[req.entrypoint] = req.source;

  try {
    const out = await activeEngine.compile({ entrypoint: req.entrypoint, files });
    const result: BuildResult = {
      buildId, cached: false, status: out.ok && out.pdf ? 'success' : 'error',
      durationMs: Math.round(performance.now() - start),
      diagnostics: parseDiagnostics(out.stderr ?? '', out.log ?? '', activeEngine.name),
      pdfBytes: out.pdf, synctexRaw: out.synctex,
      log: out.log && out.log.length > MAX_LOG_CHARS ? out.log.slice(-MAX_LOG_CHARS) : out.log,
    };
    if (result.status === 'success') {
      buildCache.set(buildId, result);
      if (buildCache.size > MAX_CACHE_ENTRIES) {
        const oldest = buildCache.keys().next().value;
        if (oldest) buildCache.delete(oldest);
      }
    }
    return result;
  } catch (err) {
    return {
      buildId, cached: false, status: 'error', durationMs: Math.round(performance.now() - start),
      diagnostics: [{ severity: 'error', message: err instanceof Error ? err.message : 'LaTeX compilation failed', source: activeEngine.name }],
    };
  }
}
