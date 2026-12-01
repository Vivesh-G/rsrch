import { For, Show, type JSX } from 'solid-js';
import { layoutStore, type PanelId } from '../stores';
import {
  IconChat,
  IconChevronLeft,
  IconChevronRight,
  IconDoc,
  IconFolder,
  IconPencil,
  IconRef,
} from './Icons';

interface NavEntry {
  id: PanelId;
  label: string;
  buttonId: string;
  icon: () => JSX.Element;
}

const NAV_ITEMS: NavEntry[] = [
  { id: 'viewer', label: 'PDF Viewer', buttonId: 'rightNavViewer', icon: () => <IconDoc size={15} /> },
  { id: 'chat', label: 'AI Chat', buttonId: 'rightNavChat', icon: () => <IconChat size={15} /> },
  { id: 'notes', label: 'Notes', buttonId: 'rightNavNotes', icon: () => <IconPencil size={15} /> },
  { id: 'assets', label: 'Assets', buttonId: 'rightNavAssets', icon: () => <IconFolder size={15} /> },
  { id: 'bibtex', label: 'BibTeX', buttonId: 'rightNavBibtex', icon: () => <IconRef size={15} /> },
];

export function RightSidebar() {
  const collapsed = () => layoutStore.rightSidebarCollapsed();

  return (
    <aside
      class={`right-sidebar ${collapsed() ? 'collapsed' : ''}`}
      id="rightSidebar"
      aria-label="Panel Navigation Sidebar"
    >
      <div class="right-sidebar-head">
        <button
          class="icon-btn small right-sidebar-toggle"
          id="rightSidebarToggle"
          title={collapsed() ? 'Expand right sidebar' : 'Collapse right sidebar'}
          aria-label={collapsed() ? 'Expand right sidebar' : 'Collapse right sidebar'}
          aria-expanded={!collapsed()}
          onClick={() => layoutStore.toggleRightSidebar()}
          type="button"
        >
          <Show when={collapsed()} fallback={<IconChevronRight size={13} />}>
            <IconChevronLeft size={13} />
          </Show>
        </button>
      </div>

      <div class="right-sidebar-nav">
        <For each={NAV_ITEMS}>
          {(item) => {
            const isOpen = () => layoutStore.isPanelOpen(item.id);
            return (
              <button
                class={`right-sidebar-btn ${isOpen() ? 'active' : 'docked'}`}
                id={item.buttonId}
                title={`${item.label} (${isOpen() ? 'Open — click to close' : 'Collapsed — click to open'})`}
                aria-pressed={isOpen()}
                aria-label={`Toggle ${item.label} panel`}
                onClick={() => layoutStore.togglePanel(item.id)}
                type="button"
              >
                <Show when={isOpen()}>
                  <span class="right-sidebar-active-bar" />
                </Show>
                {item.icon()}
                <span class="right-sidebar-tooltip" aria-hidden="true">
                  {item.label}
                  <small>{isOpen() ? 'Open' : 'Collapsed'}</small>
                </span>
              </button>
            );
          }}
        </For>
      </div>
    </aside>
  );
}
