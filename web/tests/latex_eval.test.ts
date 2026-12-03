import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { installNodeWorkerHost, WasmTexCompiler, type NodeWorkerHostInstallation } from 'wasmtex/node';
import { forwardSync, parseSyncTex } from '../src/core/synctex';
import { WasmTexEngine, type WasmTexCompilerLike } from '../src/core/wasmtexEngine';
import { compileLatexInMemory, registerWasmLatexEngine } from '../src/core/workers/latex.worker';

const PUBLIC_DIR = path.resolve(__dirname, '../public');
const ASSET_BASE = 'http://localhost/';
const TEXLIVE_URL = 'https://texlive.corca.ai/snapshots/2025-92e10d3241a312f0/2025/';

const DOCS = {
  minimal: `\\documentclass{article}
\\begin{document}
Hello, WasmTeX!
\\end{document}
`,
  defaultTemplate: `\\documentclass{article}
\\usepackage{amsmath, amssymb}
\\title{Untitled Paper}
\\author{Researcher}
\\date{\\today}
\\begin{document}
\\maketitle
\\section{Introduction}
Write your paper here.
\\begin{equation}
E = mc^2
\\end{equation}
\\end{document}
`,
  editedTemplate: `\\documentclass{article}
\\usepackage{amsmath, amssymb}
\\title{Benchmark Paper}
\\author{Researcher}
\\date{\\today}
\\begin{document}
\\maketitle
\\section{Introduction}
Updated introduction paragraph with inline math $\\alpha + \\beta = \\gamma$.
\\section{Methodology}
\\begin{align}
f(x) &= \\int_{-\\infty}^{\\infty} e^{-x^2} dx \\\\
     &= \\sqrt{\\pi}
\\end{align}
\\end{document}
`,
  richAcademic: `\\documentclass[11pt]{article}
\\usepackage{amsmath, amssymb, booktabs, geometry}
\\geometry{margin=1in}
\\title{Empirical Evaluation of Browser-Native \\LaTeX{} Compilation}
\\author{Rsrch Benchmark Suite}
\\date{2026}
\\begin{document}
\\maketitle
\\begin{abstract}
We benchmark WebAssembly-based \\LaTeX{} compilation across cold starts, incremental edits, math-heavy documents, and diagnostic recovery.
\\end{abstract}
\\section{Introduction}
\\begin{equation}
\\mathrm{Attention}(Q, K, V) = \\mathrm{softmax}\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right) V
\\end{equation}
\\section{Results}
\\begin{table}[h]
\\centering
\\begin{tabular}{lcc}
\\toprule
Engine & Cold (ms) & Warm (ms) \\\\
\\midrule
pdfLaTeX & 1200 & 350 \\\\
\\bottomrule
\\end{tabular}
\\caption{Benchmark table.}
\\end{table}
\\newpage
\\section{Appendix}
Second page content for SyncTeX verification.
\\end{document}
`,
  syntaxError: `\\documentclass{article}
\\begin{document}
\\section{Broken}
This calls an \\undefinedmacro{oops} on line 4.
\\end{document}
`,
};

function createNodeEngine(engine: 'pdflatex' | 'xelatex' | 'lualatex', enableWarmup = true) {
  return new WasmTexEngine({
    assetBaseUrl: ASSET_BASE,
    texliveUrl: TEXLIVE_URL,
    engine,
    persistentCache: false,
    enableWarmup,
    compilerFactory: (opts) => new WasmTexCompiler(opts) as unknown as WasmTexCompilerLike,
  });
}

describe('WasmTeX LaTeX Engine Live Eval Suite', () => {
  let host: NodeWorkerHostInstallation;
  let pdfEngine: WasmTexEngine;
  const metrics: Array<{ name: string; durationMs: number; status: string; pdfBytes: number; synctex: boolean; errors: number }> = [];

  beforeAll(async () => {
    host = installNodeWorkerHost({ publicDir: PUBLIC_DIR, assetBaseUrl: ASSET_BASE });
    pdfEngine = createNodeEngine('pdflatex', true);
    registerWasmLatexEngine(pdfEngine);
    await pdfEngine.prewarm();
  }, 30_000);

  afterAll(() => {
    pdfEngine?.dispose();
    registerWasmLatexEngine(null);
    host?.dispose();
    if (metrics.length) {
      console.log('\n=== WasmTeX Eval Metrics ===');
      console.table(metrics);
    }
  });

  it('1. cold compile: minimal article (pdflatex)', async () => {
    const res = await compileLatexInMemory({
      docId: 'eval_min', entrypoint: 'main.tex', source: DOCS.minimal, assets: [],
    });
    metrics.push({
      name: '1. minimal (cold)', durationMs: res.durationMs, status: res.status,
      pdfBytes: res.pdfBytes?.byteLength ?? 0, synctex: Boolean(res.synctexRaw), errors: res.diagnostics.filter((d) => d.severity === 'error').length,
    });
    expect(res.status).toBe('success');
    expect(res.pdfBytes?.byteLength).toBeGreaterThan(1000);
    expect(res.synctexRaw).toBeTruthy();
  }, 30_000);

  it('2. default template with amsmath/amssymb (warm worker)', async () => {
    const res = await compileLatexInMemory({
      docId: 'eval_tpl', entrypoint: 'main.tex', source: DOCS.defaultTemplate, assets: [],
    });
    metrics.push({
      name: '2. default template (amsmath)', durationMs: res.durationMs, status: res.status,
      pdfBytes: res.pdfBytes?.byteLength ?? 0, synctex: Boolean(res.synctexRaw), errors: res.diagnostics.filter((d) => d.severity === 'error').length,
    });
    expect(res.status).toBe('success');
    expect(res.pdfBytes?.byteLength).toBeGreaterThan(10_000);
  }, 30_000);

  it('3. cache hit: identical build returns from LRU cache in <25ms', async () => {
    const res = await compileLatexInMemory({
      docId: 'eval_tpl', entrypoint: 'main.tex', source: DOCS.defaultTemplate, assets: [],
    });
    metrics.push({
      name: '3. LRU cache hit', durationMs: res.durationMs, status: res.status,
      pdfBytes: res.pdfBytes?.byteLength ?? 0, synctex: Boolean(res.synctexRaw), errors: 0,
    });
    expect(res.cached).toBe(true);
    expect(res.durationMs).toBeLessThan(25);
  });

  it('4. warm incremental edit: reused compiler compiles in <2500ms', async () => {
    const res = await compileLatexInMemory({
      docId: 'eval_tpl', entrypoint: 'main.tex', source: DOCS.editedTemplate, assets: [],
    });
    metrics.push({
      name: '4. warm incremental edit', durationMs: res.durationMs, status: res.status,
      pdfBytes: res.pdfBytes?.byteLength ?? 0, synctex: Boolean(res.synctexRaw), errors: res.diagnostics.filter((d) => d.severity === 'error').length,
    });
    expect(res.status).toBe('success');
    expect(res.cached).toBe(false);
    expect(res.durationMs).toBeLessThan(2500);
    expect(res.synctexRaw).toBeTruthy();

    // Verify SyncTeX forward sync on real engine output
    const parsed = parseSyncTex(res.synctexRaw!);
    const hit = forwardSync(parsed, 10, 'main.tex');
    expect(hit).not.toBeNull();
    expect(hit!.page).toBe(1);
  }, 30_000);

  it('5. rich 2-page academic paper (booktabs + geometry + math)', async () => {
    const res = await compileLatexInMemory({
      docId: 'eval_rich', entrypoint: 'main.tex', source: DOCS.richAcademic, assets: [],
    });
    metrics.push({
      name: '5. rich 2-page academic', durationMs: res.durationMs, status: res.status,
      pdfBytes: res.pdfBytes?.byteLength ?? 0, synctex: Boolean(res.synctexRaw), errors: res.diagnostics.filter((d) => d.severity === 'error').length,
    });
    expect(res.status).toBe('success');
    expect(res.pdfBytes?.byteLength).toBeGreaterThan(50_000);
    expect(res.synctexRaw).toBeTruthy();
  }, 30_000);

  it('6. syntax error diagnostics: flags status=error and reports line/message', async () => {
    const res = await compileLatexInMemory({
      docId: 'eval_err', entrypoint: 'main.tex', source: DOCS.syntaxError, assets: [],
    });
    const errs = res.diagnostics.filter((d) => d.severity === 'error');
    metrics.push({
      name: '6. syntax error diagnostics', durationMs: res.durationMs, status: res.status,
      pdfBytes: res.pdfBytes?.byteLength ?? 0, synctex: Boolean(res.synctexRaw), errors: errs.length,
    });
    expect(res.status).toBe('error');
    expect(errs.length).toBeGreaterThan(0);
    expect(errs.some((e) => /undefined control sequence/i.test(e.message))).toBe(true);
  }, 30_000);

  it('7. recovery after syntax error stays warm and compiles cleanly', async () => {
    const res = await compileLatexInMemory({
      docId: 'eval_err', entrypoint: 'main.tex', source: `${DOCS.editedTemplate}\n% post-error recovery\n`, assets: [],
    });
    metrics.push({
      name: '7. post-error warm recovery', durationMs: res.durationMs, status: res.status,
      pdfBytes: res.pdfBytes?.byteLength ?? 0, synctex: Boolean(res.synctexRaw), errors: 0,
    });
    expect(res.status).toBe('success');
    expect(res.cached).toBe(false);
    expect(res.durationMs).toBeLessThan(2500);
  }, 30_000);
});
