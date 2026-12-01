import { createMemo, createRoot, createSignal } from 'solid-js';

export type PanelId = 'viewer' | 'notes' | 'chat' | 'assets' | 'bibtex';

const ALL_PANELS: PanelId[] = ['viewer', 'notes', 'chat', 'assets', 'bibtex'];
const STORAGE_KEYS = {
  sidebarWidth: 'rsrch-web-sidebar-width',
  sidebarOpen: 'rsrch-web-sidebar-open',
  panelOrder: 'rsrch-web-panel-order',
  openPanels: 'rsrch-web-open-panels',
};

export const MIN_SIDEBAR_WIDTH = 180;
export const MAX_SIDEBAR_WIDTH = 420;
export const DEFAULT_SIDEBAR_WIDTH = 240;

function readJson<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Ignore storage write errors
  }
}

export function createLayoutStore() {
  return createRoot(() => {
    const [sidebarWidth, setSidebarWidthSignal] = createSignal<number>(
      readJson<number>(STORAGE_KEYS.sidebarWidth, DEFAULT_SIDEBAR_WIDTH),
    );
    const [sidebarOpen, setSidebarOpenSignal] = createSignal<boolean>(
      readJson<boolean>(STORAGE_KEYS.sidebarOpen, true),
    );
    const [rightSidebarCollapsed, setRightSidebarCollapsedSignal] = createSignal<boolean>(
      readJson<boolean>('rsrch-web-right-sidebar-collapsed', false),
    );
    const [panelOrder, setPanelOrderSignal] = createSignal<PanelId[]>(
      readJson<PanelId[]>(STORAGE_KEYS.panelOrder, ALL_PANELS),
    );
    const [openPanels, setOpenPanelsSignal] = createSignal<PanelId[]>(
      readJson<PanelId[]>(STORAGE_KEYS.openPanels, ['viewer', 'notes']),
    );

    const visiblePanels = createMemo(() => {
      const openSet = new Set(openPanels());
      return panelOrder().filter((p) => openSet.has(p));
    });

    const closedPanels = createMemo(() => {
      const openSet = new Set(openPanels());
      return panelOrder().filter((p) => !openSet.has(p));
    });

    const isPanelOpen = (id: PanelId) => openPanels().includes(id);

    const setSidebarWidth = (width: number) => {
      const clamped = Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(width)));
      setSidebarWidthSignal(clamped);
      writeJson(STORAGE_KEYS.sidebarWidth, clamped);
    };

    const setSidebarOpen = (open: boolean) => {
      setSidebarOpenSignal(open);
      writeJson(STORAGE_KEYS.sidebarOpen, open);
    };

    const toggleSidebar = () => setSidebarOpen(!sidebarOpen());

    const toggleRightSidebar = () => {
      const next = !rightSidebarCollapsed();
      setRightSidebarCollapsedSignal(next);
      writeJson('rsrch-web-right-sidebar-collapsed', next);
    };

    const openPanel = (id: PanelId) => {
      if (isPanelOpen(id)) return;
      const next = [...openPanels(), id];
      setOpenPanelsSignal(next);
      writeJson(STORAGE_KEYS.openPanels, next);
    };

    const closePanel = (id: PanelId) => {
      if (!isPanelOpen(id)) return;
      const next = openPanels().filter((p) => p !== id);
      setOpenPanelsSignal(next);
      writeJson(STORAGE_KEYS.openPanels, next);
    };

    const togglePanel = (id: PanelId) => {
      if (isPanelOpen(id)) {
        closePanel(id);
      } else {
        openPanel(id);
      }
    };

    /**
     * Move a panel left/right relative to currently visible panels so closed
     * panels never absorb arrow-key moves.
     */
    const movePanel = (id: PanelId, direction: -1 | 1) => {
      const visible = visiblePanels();
      const visIdx = visible.indexOf(id);
      const targetVisIdx = visIdx + direction;
      if (visIdx === -1 || targetVisIdx < 0 || targetVisIdx >= visible.length) return;

      const swapWith = visible[targetVisIdx];
      const order = [...panelOrder()];
      const a = order.indexOf(id);
      const b = order.indexOf(swapWith);
      if (a === -1 || b === -1) return;

      [order[a], order[b]] = [order[b], order[a]];
      setPanelOrderSignal(order);
      writeJson(STORAGE_KEYS.panelOrder, order);
    };

    return {
      sidebarWidth,
      sidebarOpen,
      rightSidebarCollapsed,
      panelOrder,
      openPanels,
      visiblePanels,
      closedPanels,
      isPanelOpen,
      setSidebarWidth,
      setSidebarOpen,
      toggleSidebar,
      toggleRightSidebar,
      openPanel,
      closePanel,
      togglePanel,
      movePanel,
    };
  });
}

export const layoutStore = createLayoutStore();
