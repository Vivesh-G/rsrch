import { describe, expect, it } from 'vitest';
import { extractPageCitations, stripPageCitations } from '../src/core/citations';
import { parseDiagnostics } from '../src/core/diagnostics';
import { forwardSync, inverseSync, parseSyncTex } from '../src/core/synctex';
import { SwiftLatexEngine, type SwiftLatexWorkerLike } from '../src/core/swiftlatexEngine';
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

  it('SwiftLatexEngine creates nested folders, sets endpoint, and compiles via Worker protocol', async () => {
    const messages: Array<{ cmd: string; url?: string }> = [];

    class MockWorker implements SwiftLatexWorkerLike {
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onerror: ((ev: ErrorEvent) => void) | null = null;
      constructor() {
        queueMicrotask(() => {
          this.onmessage?.({ data: { result: 'ok' } } as MessageEvent);
        });
      }
      postMessage(msg: unknown) {
        const m = msg as { cmd: string; url?: string };
        messages.push(m);
        if (m.cmd === 'compilelatex') {
          queueMicrotask(() => {
            this.onmessage?.({
              data: {
                cmd: 'compile',
                result: 'ok',
                status: 0,
                log: 'Output written',
                pdf: new Uint8Array([37, 80, 68, 70]).buffer,
              },
            } as MessageEvent);
          });
        }
      }
      terminate() {}
    }

    const engine = new SwiftLatexEngine({
      texliveEndpoint: 'https://texlive.example.com',
      workerFactory: () => new MockWorker(),
    });

    const out = await engine.compile({
      entrypoint: 'paper.tex',
      files: {
        'figures/sub/plot.png': new Uint8Array([1, 2, 3]),
        'references.bib': new TextEncoder().encode('@article{a}'),
        'paper.tex': '\\documentclass{article}\\begin{document}Hi\\end{document}',
      },
    });

    expect(out.ok).toBe(true);
    expect(out.pdf).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(messages.find((m) => m.cmd === 'settexliveurl')?.url).toBe(
      'https://texlive.example.com/',
    );
    expect(messages.filter((m) => m.cmd === 'mkdir').map((m) => m.url)).toEqual([
      'figures',
      'figures/sub',
    ]);
    const written = messages.filter((m) => m.cmd === 'writefile').map((m) => m.url);
    expect(written[written.length - 1]).toBe('paper.tex');
    expect(messages.find((m) => m.cmd === 'setmainfile')?.url).toBe('paper.tex');
  });

  it('WasmTexEngine passes options to corca-ai/wasmtex, returns pdf, and disposes', async () => {
    const seenOpts: WasmTexCompilerOptions[] = [];
    let disposed = false;

    const engine = new WasmTexEngine({
      assetBaseUrl: '/',
      engine: 'xelatex',
      compilerFactory: (opts) => {
        seenOpts.push(opts);
        return {
          async init() {},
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

    const out = await engine.compile({
      entrypoint: 'main.tex',
      files: { 'main.tex': '\\documentclass{article}\\begin{document}Hi\\end{document}' },
    });

    expect(out.ok).toBe(true);
    expect(out.pdf).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(out.synctex).toBe('SyncTeX Version:1');
    expect(seenOpts[0]?.assetBaseUrl).toBe('/');
    expect(seenOpts[0]?.engine).toBe('xelatex');
    expect(seenOpts[0]?.mainFile).toBe('main.tex');
    expect(seenOpts[0]?.persistentCache).toBe(true);
    expect(disposed).toBe(true);
  });
});
