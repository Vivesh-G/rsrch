import { emitEvent, type InverseSyncPayload } from './events';
import { A4_PAGE_HEIGHT, A4_PAGE_WIDTH, type PageDimensions } from './synctex';

interface EmbedPdfTask<T = unknown> {
  wait?: (onOk: (value: T) => void, onErr: (err: any) => void) => void;
  toPromise?: () => Promise<T>;
}

const PAGE_LAYER_SELECTOR =
  '[data-testid^="core__page-layer-"], [data-page-index], .pdf-page-wrapper[data-page-number]';

/** Normalize an EmbedPDF Task ({ wait } or { toPromise }) into a Promise that resolves with fallback on failure. */
export function awaitTask<T>(task: EmbedPdfTask<T> | null | undefined, fallback: T): Promise<T>;
export function awaitTask<T>(task: EmbedPdfTask<T> | null | undefined): Promise<T | undefined>;
export function awaitTask<T>(task: EmbedPdfTask<T> | null | undefined, fallback?: T): Promise<T | undefined> {
  if (!task) return Promise.resolve(fallback);
  if (typeof task.wait === 'function') {
    return new Promise((resolve) => {
      try {
        task.wait!(
          (value) => resolve(value),
          () => resolve(fallback),
        );
      } catch {
        resolve(fallback);
      }
    });
  }
  if (typeof task.toPromise === 'function') {
    return task.toPromise().catch(() => fallback);
  }
  return Promise.resolve(fallback);
}

function isScrollLayoutReady(scrollApi: any): boolean {
  try {
    const layout = scrollApi?.getLayout?.();
    return Array.isArray(layout?.virtualItems) && layout.virtualItems.length > 0;
  } catch {
    return false;
  }
}

/**
 * Poll & listen for EmbedPDF layout readiness before scrolling to `pageNumber`.
 * Returns a cleanup function to cancel pending listeners/intervals.
 */
export function scrollWhenLayoutReady(
  scrollApi: any,
  scrollCapability: any,
  docId: string,
  pageNumber: number,
  onScrolled?: () => void,
  maxAttempts = 16,
): () => void {
  if (!scrollApi || !docId || !Number.isFinite(pageNumber) || pageNumber < 1) {
    return () => {};
  }

  let stopped = false;
  let attempts = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  const unsubs: Array<() => void> = [];

  const finish = () => {
    stopped = true;
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    for (const u of unsubs) {
      try {
        u();
      } catch {
        // ignore unsubscribe errors
      }
    }
    unsubs.length = 0;
  };

  const attempt = (): boolean => {
    if (stopped || !isScrollLayoutReady(scrollApi)) return false;
    try {
      scrollApi.scrollToPage({ pageNumber, behavior: 'instant' });
      onScrolled?.();
      finish();
      return true;
    } catch {
      // Transient (state torn down mid-switch) — keep retrying.
      return false;
    }
  };

  // If the layout is already ready, scroll immediately without registering timers/listeners.
  if (attempt()) {
    return () => {};
  }

  timer = setInterval(() => {
    attempts += 1;
    if (attempts >= maxAttempts) finish();
    else attempt();
  }, 250);

  try {
    const u = scrollApi.onLayoutChange?.(() => attempt());
    if (u) unsubs.push(u);
  } catch {
    // ignore
  }
  try {
    const u = scrollCapability?.onLayoutReady?.((ev: any) => {
      if (ev?.documentId === docId) attempt();
    });
    if (u) unsubs.push(u);
  } catch {
    // ignore
  }

  return finish;
}

function findPageElement(pageNumber: number): HTMLElement | null {
  const idx = pageNumber - 1;
  return (
    (document.querySelector(`[data-testid="core__page-layer-${idx}"]`) as HTMLElement | null) ||
    (document.querySelector(`[data-page-index="${idx}"]`) as HTMLElement | null) ||
    (document.querySelector(`.pdf-page-wrapper[data-page-number="${pageNumber}"]`) as HTMLElement | null)
  );
}

function extractPageIndex(pageEl: HTMLElement): number | null {
  const testIdMatch = pageEl.getAttribute('data-testid')?.match(/core__page-layer-(\d+)/);
  if (testIdMatch) return parseInt(testIdMatch[1], 10);

  const dataIndex = pageEl.getAttribute('data-page-index');
  if (dataIndex != null && /^\d+$/.test(dataIndex)) return parseInt(dataIndex, 10);

  const dataPageNum = pageEl.getAttribute('data-page-number');
  if (dataPageNum != null && /^\d+$/.test(dataPageNum)) return Math.max(0, parseInt(dataPageNum, 10) - 1);

  return null;
}

function resolvePageDimensionsPt(
  pageEl: HTMLElement | null,
  override?: PageDimensions,
): { width: number; height: number } {
  if (override?.width && override?.height && override.width > 0 && override.height > 0) {
    return { width: override.width, height: override.height };
  }
  if (pageEl) {
    const attrW = parseFloat(pageEl.getAttribute('data-page-width') || '');
    const attrH = parseFloat(pageEl.getAttribute('data-page-height') || '');
    if (Number.isFinite(attrW) && attrW > 0 && Number.isFinite(attrH) && attrH > 0) {
      return { width: attrW, height: attrH };
    }
    const rect = pageEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const ratio = rect.height / rect.width;
      const a4Ratio = A4_PAGE_HEIGHT / A4_PAGE_WIDTH;
      if (Math.abs(ratio - a4Ratio) > 0.02) {
        // US Letter (8.5 x 11 in = 612 x 792 pt)
        if (Math.abs(ratio - 792 / 612) < 0.02) {
          return { width: 612, height: 792 };
        }
        return { width: A4_PAGE_WIDTH, height: A4_PAGE_WIDTH * ratio };
      }
    }
  }
  return { width: A4_PAGE_WIDTH, height: A4_PAGE_HEIGHT };
}

/**
 * Given a DOM node/element inside an EmbedPDF page layer and client coordinates,
 * compute normalized fractions and emit an `inverse-sync` event.
 */
export function emitInverseSyncFromPoint(
  docId: string,
  target: Node | null,
  clientX: number,
  clientY: number,
  pageDims?: PageDimensions,
): boolean {
  const el = target && target.nodeType === Node.TEXT_NODE ? target.parentElement : (target as Element | null);
  const pageEl = el?.closest(PAGE_LAYER_SELECTOR) as HTMLElement | null;
  if (!pageEl) return false;

  const pageIndex = extractPageIndex(pageEl);
  if (pageIndex === null) return false;

  const pageRect = pageEl.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return false;

  const { width: pageWidth, height: pageHeight } = resolvePageDimensionsPt(pageEl, pageDims);
  const fx = Math.min(1, Math.max(0, (clientX - pageRect.left) / pageRect.width));
  const fy = Math.min(1, Math.max(0, (clientY - pageRect.top) / pageRect.height));

  const payload: InverseSyncPayload = {
    docId,
    page: pageIndex + 1,
    x: fx * pageWidth,
    y: fy * pageHeight,
    fx,
    fy,
    pageWidth,
    pageHeight,
  };
  emitEvent('inverse-sync', payload);
  return true;
}

let activePulseDelayTimer: ReturnType<typeof setTimeout> | null = null;
let activePulseRemoveTimer: ReturnType<typeof setTimeout> | null = null;
let activePulseEl: HTMLElement | null = null;

/** Cancel any pending SyncTeX highlight pulse timers and remove the active highlight element. */
export function cancelSyncTexPulse(): void {
  if (activePulseDelayTimer !== null) {
    clearTimeout(activePulseDelayTimer);
    activePulseDelayTimer = null;
  }
  if (activePulseRemoveTimer !== null) {
    clearTimeout(activePulseRemoveTimer);
    activePulseRemoveTimer = null;
  }
  if (activePulseEl) {
    activePulseEl.remove();
    activePulseEl = null;
  }
}

/** Briefly flash a highlight rectangle over an EmbedPDF page layer for forward SyncTeX. */
export function pulseSyncTexRect(
  page: number,
  x: number,
  y: number,
  width: number,
  height: number,
  pageDims?: PageDimensions,
): void {
  cancelSyncTexPulse();
  activePulseDelayTimer = setTimeout(() => {
    activePulseDelayTimer = null;
    const pageEl = findPageElement(page);
    if (!pageEl) return;

    const { width: pageWidth, height: pageHeight } = resolvePageDimensionsPt(pageEl, pageDims);

    const hl = document.createElement('div');
    hl.className = 'synctex-highlight-pulse';
    hl.style.position = 'absolute';
    hl.style.left = `${(x / pageWidth) * 100}%`;
    hl.style.bottom = `${(1 - y / pageHeight) * 100}%`;
    hl.style.width = `${(width / pageWidth) * 100}%`;
    hl.style.height = `${(height / pageHeight) * 100}%`;
    hl.style.backgroundColor = 'rgba(255, 200, 0, 0.4)';
    hl.style.zIndex = '999';
    hl.style.pointerEvents = 'none';
    hl.style.borderRadius = '4px';
    hl.style.animation = 'pulse-fade 1.5s ease-out forwards';

    pageEl.appendChild(hl);
    activePulseEl = hl;
    activePulseRemoveTimer = setTimeout(() => {
      activePulseRemoveTimer = null;
      hl.remove();
      if (activePulseEl === hl) activePulseEl = null;
    }, 1600);
  }, 100);
}
