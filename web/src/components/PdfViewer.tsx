import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { inverseSync, parseSyncTex } from '../core/synctex';
import type { DocumentRecord } from '../core/types';
import { getDriver, notesStore } from '../stores';
import { emitAppEvent, onAppEvent } from './events';
import { IconClose, IconTrash, IconZoomIn, IconZoomOut } from './Icons';

interface SyncTexHighlight { page: number; x: number; y: number; width: number; height: number; }

function PdfPageCanvas(props: {
  pdf: PDFDocumentProxy; pageNum: number; scale: number; isLatex: boolean;
  docId: string; pulse: SyncTexHighlight | null;
}) {
  let containerRef: HTMLDivElement | undefined;
  let canvasRef: HTMLCanvasElement | undefined;
  let renderTask: { cancel(): void } | null = null;
  let pageW = 595.28, pageH = 841.89;
  const [rendered, setRendered] = createSignal(false);

  const cancelTask = () => { try { renderTask?.cancel(); } catch {} renderTask = null; };

  const renderPage = async () => {
    if (!canvasRef) return;
    cancelTask();
    const pdf = props.pdf;
    let page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>;
    try { page = await pdf.getPage(props.pageNum); } catch { return; }
    if (pdf !== props.pdf) { page.cleanup(); return; }
    try {
      const base = page.getViewport({ scale: 1 });
      pageW = base.width;
      pageH = base.height;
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
      renderTask = task;
      await task.promise;
      if (renderTask === task) { renderTask = null; setRendered(true); }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'RenderingCancelledException')) console.error('PDF page render error:', err);
    } finally {
      page.cleanup();
    }
  };

  createEffect(() => {
    void props.scale;
    void props.pdf;
    if (!containerRef) return;
    if (props.pageNum <= 2) { void renderPage(); onCleanup(cancelTask); return; }

    const obs = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) { obs.disconnect(); void renderPage(); } },
      { rootMargin: '400px 0px' },
    );
    obs.observe(containerRef);
    onCleanup(() => { obs.disconnect(); cancelTask(); });
  });

  const handleDblClick = (e: MouseEvent) => {
    const raw = props.isLatex ? notesStore.buildResults[props.docId]?.synctexRaw : undefined;
    if (!raw || !canvasRef) return;
    const rect = canvasRef.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const hit = inverseSync(
      parseSyncTex(raw), props.pageNum,
      (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height,
      { width: pageW, height: pageH },
    );
    if (hit) emitAppEvent('jump-to-line', { docId: props.docId, line: hit.line });
  };

  return (
    <div
      ref={containerRef}
      data-pdf-page={props.pageNum}
      class={`pdf-page-frame ${rendered() ? '' : 'is-pending'}`}
      onDblClick={handleDblClick}
    >
      <canvas ref={canvasRef} style={{ display: 'block' }} />
      <Show when={props.pulse?.page === props.pageNum ? props.pulse : null}>
        {(hl) => (
          <div
            class="synctex-pulse"
            style={{
              left: `${(hl().x / pageW) * 100}%`,
              top: `${(hl().y / pageH) * 100}%`,
              width: `${Math.max((hl().width / pageW) * 100, 8)}%`,
              height: `${Math.max((hl().height / pageH) * 100, 2)}%`,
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
  let currentProxy: PDFDocumentProxy | null = null;

  const [pdfDoc, setPdfDoc] = createSignal<PDFDocumentProxy | null>(null);
  const [pageCount, setPageCount] = createSignal(0);
  const [scale, setScale] = createSignal(1.15);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [pulse, setPulse] = createSignal<SyncTexHighlight | null>(null);

  const swapProxy = (next: PDFDocumentProxy | null) => {
    const old = currentProxy;
    currentProxy = next;
    setPdfDoc(next);
    if (old && old !== next) setTimeout(() => void old.destroy(), 1500);
  };

  createEffect(() => {
    const docId = props.doc.id;
    void (notesStore.pdfRevisions[docId] ?? 0);
    let cancelled = false;

    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const blob = await getDriver().getPdfBlob(docId);
        if (cancelled) return;
        if (!blob) { swapProxy(null); setPageCount(0); return; }
        const pdfjs = await import('pdfjs-dist');
        if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const loaded = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), useWorkerFetch: false }).promise;
        if (cancelled) { await loaded.destroy(); return; }
        swapProxy(loaded);
        setPageCount(loaded.numPages);
      } catch (err) {
        if (!cancelled) { setError(err instanceof Error ? err.message : 'Failed to load PDF'); swapProxy(null); setPageCount(0); }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    onCleanup(() => { cancelled = true; clearTimeout(pulseTimer); });
  });

  onCleanup(() => { currentProxy?.destroy(); currentProxy = null; });

  const scrollToPage = (p: number) =>
    scrollerRef?.querySelector<HTMLElement>(`[data-pdf-page="${p}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  createEffect(() => {
    const docId = props.doc.id;
    const u1 = onAppEvent('jump-to-page', (p) => { if (!p.docId || p.docId === docId) scrollToPage(p.page); });
    const u2 = onAppEvent('scroll-to-rect', (p) => {
      if (p.docId && p.docId !== docId) return;
      scrollToPage(p.page);
      setPulse(p);
      clearTimeout(pulseTimer);
      pulseTimer = setTimeout(() => setPulse(null), 2200);
    });
    onCleanup(() => { u1(); u2(); });
  });

  const title = () => props.doc.noteTitle || props.doc.name;
  const stepZoom = (delta: number) =>
    setScale((s) => Math.max(0.5, Math.min(3, Number((s + delta).toFixed(2)))));

  return (
    <div id="docView" class="doc-view">
      <div class="viewer-toolbar">
        <div class="viewer-title" title={props.doc.name}>
          <span class="truncate fw-600">{title()}</span>
          <Show when={pageCount() > 0}><span class="muted fs-11 shrink-0">{pageCount()} pp.</span></Show>
        </div>

        <div class="viewer-controls">
          <button type="button" class="icon-btn small" aria-label="Zoom out" title="Zoom out" onClick={() => stepZoom(-0.15)}>
            <IconZoomOut size={13} />
          </button>
          <span
            id="zoomLabel" class="zoom-label" role="button" tabIndex={0}
            aria-label="Reset zoom" title="Reset zoom"
            onClick={() => setScale(1.15)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setScale(1.15); } }}
          >
            {Math.round(scale() * 100)}%
          </span>
          <button type="button" class="icon-btn small" aria-label="Zoom in" title="Zoom in" onClick={() => stepZoom(0.15)}>
            <IconZoomIn size={13} />
          </button>
          <Show when={props.onDeleteDoc}>
            <button type="button" class="icon-btn small" id="deleteDocBtn" title={`Delete "${title()}"`} aria-label={`Delete "${title()}"`} onClick={() => props.onDeleteDoc?.(props.doc.id, title())}>
              <IconTrash size={13} />
            </button>
          </Show>
          <Show when={props.onClose}>
            <button type="button" class="icon-btn small panel-close-btn" title="Close PDF viewer (move to right sidebar)" aria-label="Close PDF viewer panel" onClick={props.onClose}>
              <IconClose size={13} />
            </button>
          </Show>
        </div>
      </div>

      <div ref={scrollerRef} class="viewer-body">
        <Show when={loading()}><div class="pdf-loading-spinner">Rendering PDF…</div></Show>
        <Show when={error()}>{(msg) => <div role="alert" class="text-danger pad-16 text-center">{msg()}</div>}</Show>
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
            <For each={Array.from({ length: pageCount() }, (_, i) => i + 1)}>
              {(pageNum) => (
                <PdfPageCanvas pdf={pdf()} pageNum={pageNum} scale={scale()} isLatex={props.doc.docType === 'latex'} docId={props.doc.id} pulse={pulse()} />
              )}
            </For>
          )}
        </Show>
      </div>
    </div>
  );
}
