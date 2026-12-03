import { createMemo, createRoot, createSignal } from 'solid-js';

export type PanelId = 'viewer' | 'notes' | 'chat' | 'assets' | 'bibtex';
const ALL_PANELS: PanelId[] = ['viewer', 'notes', 'chat', 'assets', 'bibtex'];

export const MIN_SIDEBAR_WIDTH = 180;
export const MAX_SIDEBAR_WIDTH = 420;
export const DEFAULT_SIDEBAR_WIDTH = 240;

const readJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const writeJson = (key: string, val: unknown) => {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(val)); } catch {}
};

function persistedSignal<T>(key: string, fallback: T) {
  const [get, set] = createSignal<T>(readJson(key, fallback));
  return [get, (v: T) => { set(() => v); writeJson(key, v); }] as const;
}

export function createLayoutStore() {
  return createRoot(() => {
    const [sidebarWidth, setSidebarWidthRaw] = persistedSignal('rsrch-web-sidebar-width', DEFAULT_SIDEBAR_WIDTH);
    const [sidebarOpen, setSidebarOpen] = persistedSignal('rsrch-web-sidebar-open', true);
    const [rightSidebarCollapsed, setRightSidebarCollapsed] = persistedSignal('rsrch-web-right-sidebar-collapsed', false);
    const [panelOrder, setPanelOrder] = persistedSignal<PanelId[]>('rsrch-web-panel-order', ALL_PANELS);
    const [openPanels, setOpenPanels] = persistedSignal<PanelId[]>('rsrch-web-open-panels', ['viewer', 'notes']);

    const visiblePanels = createMemo(() => {
      const open = new Set(openPanels());
      return panelOrder().filter((p) => open.has(p));
    });
    const closedPanels = createMemo(() => {
      const open = new Set(openPanels());
      return panelOrder().filter((p) => !open.has(p));
    });
    const isPanelOpen = (id: PanelId) => openPanels().includes(id);

    const setSidebarWidth = (w: number) =>
      setSidebarWidthRaw(Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(w))));
    const toggleSidebar = () => setSidebarOpen(!sidebarOpen());
    const toggleRightSidebar = () => setRightSidebarCollapsed(!rightSidebarCollapsed());
    const openPanel = (id: PanelId) => { if (!isPanelOpen(id)) setOpenPanels([...openPanels(), id]); };
    const closePanel = (id: PanelId) => { if (isPanelOpen(id)) setOpenPanels(openPanels().filter((p) => p !== id)); };
    const togglePanel = (id: PanelId) => (isPanelOpen(id) ? closePanel(id) : openPanel(id));

    const movePanel = (id: PanelId, dir: -1 | 1) => {
      const vis = visiblePanels();
      const idx = vis.indexOf(id);
      const target = idx + dir;
      if (idx === -1 || target < 0 || target >= vis.length) return;
      const order = [...panelOrder()];
      const a = order.indexOf(id), b = order.indexOf(vis[target]);
      if (a === -1 || b === -1) return;
      [order[a], order[b]] = [order[b], order[a]];
      setPanelOrder(order);
    };

    return {
      sidebarWidth, sidebarOpen, rightSidebarCollapsed, panelOrder, openPanels,
      visiblePanels, closedPanels, isPanelOpen, setSidebarWidth, setSidebarOpen,
      toggleSidebar, toggleRightSidebar, openPanel, closePanel, togglePanel, movePanel,
    };
  });
}

export const layoutStore = createLayoutStore();
