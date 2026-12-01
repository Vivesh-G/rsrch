import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { inverseSync, parseSyncTex } from '../core/synctex';
import type { DocumentRecord } from '../core/types';
import { getDriver, notesStore } from '../stores';
import { emitAppEvent, onAppEvent } from './events';
import { IconClose, IconTrash, IconZoomIn, IconZoomOut } from './Icons';

interface SyncTexHighlight {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfPageCanvasProps {
  pdf: PDFDocumentProxy;
  pageNum: number;
  scale: number;
  isLatex: boolean;
  docId: string;
  pulse: SyncTexHighlight | null;
}

function PdfPageCanvas(props: PdfPageCanvasProps) {
  let containerRef: HTMLDivElement | undefined;
  let canvasRef: HTMLCanvasElement | undefined;
  let activeRenderTask: { cancel(): void } | null = null;
  let pageWidthPt = 595.28;
  let pageHeightPt = 841.89;
  const [rendered, setRendered] = createSignal(false);

  const renderPage = async () => {
    if (!canvasRef) return;
    if (activeRenderTask) {
      try {
        activeRenderTask.cancel();
      } catch {
        // Ignore cancel errors
      }
      activeRenderTask = null;
    }

    const pdf = props.pdf;
    let page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>;
    try {
      page = await pdf.getPage(props.pageNum);
    } catch {
      return; // proxy replaced/destroyed mid-flight; a newer render will follow
    }
    if (pdf !== props.pdf) {
      page.cleanup();
      return;
    }
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      pageWidthPt = baseViewport.width;
      pageHeightPt = baseViewport.height;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: props.scale });
      const ctx = canvasRef.getContext('2d');
      if (!ctx) return;

      canvasRef.width = Math.floor(viewport.width * dpr);
      canvasRef.height = Math.floor(viewport.height * dpr);
      canvasRef.style.width = `${Math.floor(viewport.width)}px`;
      canvasRef.style.height = `${Math.floor(viewport.height)}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const task = page.render({ canvas: canvasRef, canvasContext: ctx, viewport });
      activeRenderTask = task;
      await task.promise;
      if (activeRenderTask === task) {
        activeRenderTask = null;
        setRendered(true);
      }
    } catch (err) {
      // Ignore expected RenderingCancelledException on rapid zoom/reload
      if (!(err instanceof Error && err.name === 'RenderingCancelledException')) {
        console.error('PDF page render error:', err);
      }
    } finally {
      page.cleanup();
    }
  };

  createEffect(() => {
    void props.scale;
    void props.pdf;
    if (!containerRef) return;

    // Render first two pages eagerly so newly compiled PDFs appear immediately
    if (props.pageNum <= 2) {
      void renderPage();
      onCleanup(() => {
        activeRenderTask?.cancel();
        activeRenderTask = null;
      });
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect();
          void renderPage();
        }
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(containerRef);
    onCleanup(() => {
      observer.disconnect();
      activeRenderTask?.cancel();
      activeRenderTask = null;
    });
  });

  const handleDoubleClick = (e: MouseEvent) => {
    if (!props.isLatex || !canvasRef) return;
    const build = notesStore.buildResults[props.docId];
    if (!build?.synctexRaw) return;

    const rect = canvasRef.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const clickXNorm = (e.clientX - rect.left) / rect.width;
    const clickYNorm = (e.clientY - rect.top) / rect.height;
    const parsed = parseSyncTex(build.synctexRaw);
    const hit = inverseSync(parsed, props.pageNum, clickXNorm, clickYNorm, {
      width: pageWidthPt,
      height: pageHeightPt,
    });
    if (hit) {
      emitAppEvent('jump-to-line', { docId: props.docId, line: hit.line });
    }
  };

  return (
    <div
      ref={containerRef}
      data-pdf-page={props.pageNum}
      onDblClick={handleDoubleClick}
      style={{
        position: 'relative',
        margin: '0 auto 14px',
        background: '#ffffff',
        'box-shadow': '0 2px 12px rgba(0, 0, 0, 0.25)',
        'min-height': rendered() ? undefined : '400px',
        width: 'fit-content',
      }}
    >
      <canvas ref={canvasRef} style={{ display: 'block' }} />

      <Show when={props.pulse && props.pulse.page === props.pageNum ? props.pulse : null}>
        {(hl) => (
          <div
            style={{
              position: 'absolute',
              left: `${(hl().x / pageWidthPt) * 100}%`,
              top: `${(hl().y / pageHeightPt) * 100}%`,
              width: `${Math.max((hl().width / pageWidthPt) * 100, 8)}%`,
              height: `${Math.max((hl().height / pageHeightPt) * 100, 2)}%`,
              background: 'rgba(250, 204, 21, 0.45)',
              border: '1px solid rgba(234, 179, 8, 0.9)',
              'border-radius': '3px',
              'pointer-events': 'none',
            }}
          />
        )}
      </Show>
    </div>
  );
}

export interface PdfViewerProps {
  doc: DocumentRecord;
  onDeleteDoc?: (docId: string, title: string) => void;
  onClose?: () => void;
}

export function PdfViewer(props: PdfViewerProps) {
  let scrollerRef: HTMLDivElement | undefined;
  let pulseTimer: ReturnType<typeof setTimeout> | undefined;

  const [pdfDoc, setPdfDoc] = createSignal<PDFDocumentProxy | null>(null);
  let currentProxy: PDFDocumentProxy | null = null;

  // Publish the new proxy first, and only destroy the old one after pages have
  // re-rendered against the new one (destroying early broke in-flight renders).
  const swapProxy = (next: PDFDocumentProxy | null) => {
    const old = currentProxy;
    currentProxy = next;
    setPdfDoc(next);
    if (old && old !== next) setTimeout(() => void old.destroy(), 1500);
  };
  const [pageCount, setPageCount] = createSignal(0);
  const [scale, setScale] = createSignal(1.15);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [pulse, setPulse] = createSignal<SyncTexHighlight | null>(null);

  createEffect(() => {
    const docId = props.doc.id;
    // Track monotonic pdfRevisions so every successful LaTeX compile reloads immediately
    void (notesStore.pdfRevisions[docId] ?? 0);

    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const blob = await getDriver().getPdfBlob(docId);
        if (cancelled) return;
        if (!blob) {
          swapProxy(null);
          setPageCount(0);
          return;
        }
        const pdfjs = await import('pdfjs-dist');
        if (!pdfjs.GlobalWorkerOptions.workerSrc) {
          pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        }
        const data = new Uint8Array(await blob.arrayBuffer());
        const task = pdfjs.getDocument({ data, useWorkerFetch: false });
        const loaded = await task.promise;
        if (cancelled) {
          await loaded.destroy();
          return;
        }
        swapProxy(loaded);
        setPageCount(loaded.numPages);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load PDF');
          swapProxy(null);
          setPageCount(0);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();

    onCleanup(() => {
      cancelled = true;
      if (pulseTimer) clearTimeout(pulseTimer);
    });
  });

  onCleanup(() => {
    const p = currentProxy;
    currentProxy = null;
    if (p) void p.destroy();
  });

  const scrollToPage = (pageNum: number) => {
    const el = scrollerRef?.querySelector<HTMLElement>(`[data-pdf-page="${pageNum}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  createEffect(() => {
    const docId = props.doc.id;
    const unsubPage = onAppEvent('jump-to-page', (payload) => {
      if (payload.docId && payload.docId !== docId) return;
      scrollToPage(payload.page);
    });
    const unsubRect = onAppEvent('scroll-to-rect', (payload) => {
      if (payload.docId && payload.docId !== docId) return;
      scrollToPage(payload.page);
      setPulse(payload);
      if (pulseTimer) clearTimeout(pulseTimer);
      pulseTimer = setTimeout(() => setPulse(null), 2200);
    });
    onCleanup(() => {
      unsubPage();
      unsubRect();
    });
  });

  const pageNumbers = () => Array.from({ length: pageCount() }, (_, i) => i + 1);
  const title = () => props.doc.noteTitle || props.doc.name;

  return (
    <div id="docView" class="doc-view" style={{ display: 'flex', 'flex-direction': 'column', flex: 1, height: '100%', overflow: 'hidden' }}>
      <div class="viewer-toolbar" style={{ padding: '10px 14px', gap: '10px' }}>
        <div class="viewer-title" title={props.doc.name} style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'min-width': 0, overflow: 'hidden' }}>
          <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-weight': 600 }}>{title()}</span>
          <Show when={pageCount() > 0}>
            <span class="muted" style={{ 'font-size': '11.5px', 'flex-shrink': 0 }}>
              {pageCount()} pp.
            </span>
          </Show>
        </div>

        <div class="viewer-controls" style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-shrink': 0 }}>
          <button
            type="button"
            class="icon-btn small"
            aria-label="Zoom out"
            title="Zoom out"
            onClick={() => setScale((s) => Math.max(0.5, Number((s - 0.15).toFixed(2))))}
          >
            <IconZoomOut size={13} />
          </button>
          <span
            id="zoomLabel"
            class="zoom-label"
            role="button"
            tabIndex={0}
            aria-label="Reset zoom"
            title="Reset zoom"
            onClick={() => setScale(1.15)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setScale(1.15);
              }
            }}
          >
            {Math.round(scale() * 100)}%
          </span>
          <button
            type="button"
            class="icon-btn small"
            aria-label="Zoom in"
            title="Zoom in"
            onClick={() => setScale((s) => Math.min(3, Number((s + 0.15).toFixed(2))))}
          >
            <IconZoomIn size={13} />
          </button>

          <Show when={props.onDeleteDoc}>
            <button
              type="button"
              class="icon-btn small"
              id="deleteDocBtn"
              title={`Delete "${title()}"`}
              aria-label={`Delete "${title()}"`}
              onClick={() => props.onDeleteDoc?.(props.doc.id, title())}
            >
              <IconTrash size={13} />
            </button>
          </Show>

          <Show when={props.onClose}>
            <button
              type="button"
              class="icon-btn small panel-close-btn"
              title="Close PDF viewer (move to right sidebar)"
              aria-label="Close PDF viewer panel"
              onClick={props.onClose}
            >
              <IconClose size={13} />
            </button>
          </Show>
        </div>
      </div>

      <div
        ref={scrollerRef}
        class="viewer-body"
        style={{
          flex: 1,
          'overflow-y': 'auto',
          padding: '16px',
        }}
      >
        <Show when={loading()}>
          <div class="pdf-loading-spinner">Rendering PDF…</div>
        </Show>

        <Show when={error()}>
          {(msg) => (
            <div role="alert" style={{ color: '#ef4444', padding: '16px', 'font-size': '13px', 'text-align': 'center' }}>
              {msg()}
            </div>
          )}
        </Show>

        <Show when={!loading() && !error() && !pdfDoc()}>
          <div class="panel-empty">
            <h3>{props.doc.docType === 'latex' ? 'No compiled PDF yet' : 'PDF unavailable'}</h3>
            <p>
              {props.doc.docType === 'latex'
                ? 'Click Compile in the LaTeX editor to generate a PDF preview.'
                : 'No PDF binary stored for this document.'}
            </p>
          </div>
        </Show>

        <Show when={pdfDoc()}>
          {(pdf) => (
            <For each={pageNumbers()}>
              {(pageNum) => (
                <PdfPageCanvas
                  pdf={pdf()}
                  pageNum={pageNum}
                  scale={scale()}
                  isLatex={props.doc.docType === 'latex'}
                  docId={props.doc.id}
                  pulse={pulse()}
                />
              )}
            </For>
          )}
        </Show>
      </div>
    </div>
  );
}
