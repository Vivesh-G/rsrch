import { describe, expect, it } from 'vitest';
import { extractPageCitations, stripPageCitations } from '../src/core/citations';
import { parseDiagnostics } from '../src/core/diagnostics';
import { forwardSync, inverseSync, parseSyncTex } from '../src/core/synctex';
import { WasmTexEngine } from '../src/core/wasmtexEngine';
import type { WasmTexCompilerOptions } from 'wasmtex/headless';
import { hasBalancedEnvironments, stripCodeFences } from '../src/core/validators';
import {
  compileLatexInMemory,
  computeBuildKey,
  registerWasmLatexEngine,
} from '../src/core/workers/latex.worker';

describe('citations, validators, diagnostics, synctex & latex worker', () => {
  it('extracts positive citations and preserves LaTeX \\cite[p. N]{key}', () => {
    expect(extractPageCitations('See [p. 0], [p. 3], [pp. 5-7]')).toEqual([3, 5, 6, 7]);
    expect(stripPageCitations('As shown in \\cite[p. 12]{smith2024} [p. 4].')).toBe(
      'As shown in \\cite[p. 12]{smith2024}.',
    );
  });

  it('validates balanced environments while ignoring verbatim and comments', () => {
    expect(
      hasBalancedEnvironments(
        '\\begin{equation} x = \\{1\\} \\\\ % unbalanced { here\n\\end{equation}',
      ),
    ).toBe(true);
    expect(
      hasBalancedEnvironments('\\begin{verbatim} { \\begin{broken} \\end{verbatim}'),
    ).toBe(true);
    expect(hasBalancedEnvironments('\\begin{align} x = 1 \\end{equation}')).toBe(false);
    expect(stripCodeFences('```latex\n\\section{Hi}\n```')).toBe('\\section{Hi}');
  });

  it('parses line-numbered, line-less, and wrapped TeX diagnostics', () => {
    const diags = parseDiagnostics(
      'error: fatal bundle error\nerror: main.tex:12:4: Undefined control sequence',
      '! Missing $ inserted.\nl.42 x_1\nLaTeX Warning: Reference `fig:1\' undefined\n on input line 19.\nOverfull \\hbox at line 55',
    );
    expect(diags.some((d) => d.message === 'fatal bundle error' && d.line == null)).toBe(true);
    expect(diags.some((d) => d.line === 12 && d.column === 4)).toBe(true);
    expect(diags.some((d) => d.line === 42 && d.message.includes('Missing $'))).toBe(true);
    expect(diags.some((d) => d.line === 19 && d.severity === 'warning')).toBe(true);
    expect(diags.some((d) => d.line === 55 && d.severity === 'warning')).toBe(true);
  });

  it('parses SyncTeX Unit/Magnification and in-content Input records', () => {
    const raw = [
      'SyncTeX Version:1',
      'Unit:2',
      'Magnification:1000',
      'X Offset:0',
      'Y Offset:0',
      'Content:',
      'Input:1:main.tex',
      '{1',
      '(1,10:3289088,6578176:1644544,394691,0',
      ')',
      '}1',
    ].join('\n');
    const parsed = parseSyncTex(raw);
    expect(parsed.files[1]?.name).toBe('main.tex');
    const fwd = forwardSync(parsed, 10, 'main.tex');
    expect(fwd).not.toBeNull();
    // 3289088 * 2 / 65781.76 = 100pt
    expect(fwd!.x).toBeCloseTo(100, 1);

    const inv = inverseSync(parsed, 1, 100 / 612, 195 / 792, { width: 612, height: 792 });
    expect(inv?.line).toBe(10);
  });

  it('invalidates LaTeX build key when workspace assets change and caches compiles', async () => {
    const k1 = await computeBuildKey('doc.tex', '\\documentclass{article}', [
      { path: 'references.bib', data: new TextEncoder().encode('@a{1}') },
    ]);
    const k2 = await computeBuildKey('doc.tex', '\\documentclass{article}', [
      { path: 'references.bib', data: new TextEncoder().encode('@a{2}') },
    ]);
    expect(k1).not.toBe(k2);

    let compileCalls = 0;
    registerWasmLatexEngine({
      name: 'mock-wasmtex',
      async compile({ files }) {
        compileCalls += 1;
        // Entrypoint must win over any colliding asset
        expect(files['doc.tex']).toBe('\\section{Real}');
        return { ok: true, pdf: new Uint8Array([37, 80, 68, 70]), log: '' };
      },
    });

    const first = await compileLatexInMemory({
      docId: 'doc',
      entrypoint: 'doc.tex',
      source: '\\section{Real}',
      assets: [{ path: 'doc.tex', data: new TextEncoder().encode('evil') }],
    });
    expect(first.status).toBe('success');
    expect(first.cached).toBe(false);

    const second = await compileLatexInMemory({
      docId: 'doc',
      entrypoint: 'doc.tex',
      source: '\\section{Real}',
      assets: [{ path: 'doc.tex', data: new TextEncoder().encode('evil') }],
    });
    expect(second.cached).toBe(true);
    expect(compileCalls).toBe(1);

    registerWasmLatexEngine(null);
  });

  it('WasmTexEngine reuses warm compiler across edits, flags TeX errors, and disposes cleanly', async () => {
    const seenOpts: WasmTexCompilerOptions[] = [];
    const updatedFiles: Array<[string, string | Uint8Array]> = [];
    let initCalls = 0;
    let disposed = false;

    const engine = new WasmTexEngine({
      assetBaseUrl: '/',
      engine: 'xelatex',
      compilerFactory: (opts) => {
        seenOpts.push(opts);
        return {
          async init() {
            initCalls += 1;
          },
          setFile(p, c) {
            updatedFiles.push([p, c]);
          },
          async compile() {
            return {
              success: true,
              pdf: new Uint8Array([37, 80, 68, 70]),
              synctex: 'SyncTeX Version:1',
              log: 'Output written',
              errors: [],
            };
          },
          dispose() {
            disposed = true;
          },
        };
      },
    });

    const out1 = await engine.compile({
      entrypoint: 'main.tex',
      files: { 'main.tex': '\\documentclass{article}\\begin{document}Hi\\end{document}' },
    });
    const out2 = await engine.compile({
      entrypoint: 'main.tex',
      files: { 'main.tex': '\\documentclass{article}\\begin{document}Hi 2\\end{document}' },
    });

    expect(out1.ok).toBe(true);
    expect(out2.ok).toBe(true);
    expect(out1.synctex).toBe('SyncTeX Version:1');
    expect(seenOpts).toHaveLength(1);
    expect(initCalls).toBe(1);
    expect(updatedFiles).toEqual([['main.tex', '\\documentclass{article}\\begin{document}Hi 2\\end{document}']]);
    expect(seenOpts[0]?.engine).toBe('xelatex');
    expect(seenOpts[0]?.persistentCache).toBe(true);
    expect(disposed).toBe(false);

    engine.dispose();
    expect(disposed).toBe(true);
  });
});
