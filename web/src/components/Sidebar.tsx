import { For, Show } from 'solid-js';
import type { WorkspaceWithDocs } from '../core/types';
import { layoutStore, workspacesStore } from '../stores';
import {
  IconChevronLeft,
  IconChevronRight,
  IconDoc,
  IconLatex,
  IconPlus,
  IconTrash,
} from './Icons';

export interface SidebarProps {
  onCreateWorkspace: () => void;
  onAddPdfToWorkspace: (wsId: string) => void;
  onAddLatexToWorkspace: (wsId: string) => void;
  onDeleteWorkspace: (wsId: string, name: string) => void;
  onDeleteDoc: (docId: string, title: string) => void;
}

export function Sidebar(props: SidebarProps) {
  const collapsed = () => !layoutStore.sidebarOpen();

  const handleRowClick = (ws: WorkspaceWithDocs) => {
    workspacesStore.setActiveWorkspaceId(ws.id);
    workspacesStore.setActiveDocId(null);
    if (!ws.expanded) {
      void workspacesStore.toggleWorkspaceExpand(ws.id);
    }
  };

  return (
    <aside
      class={`sidebar ${collapsed() ? 'collapsed' : ''}`}
      id="sidebar"
      style={collapsed() ? undefined : { width: `${layoutStore.sidebarWidth()}px` }}
      aria-label="Workspace sidebar"
    >
      <div class="ws-head">
        <div class="ws-head-left">
          <button
            class="icon-btn small"
            id="sidebarToggle"
            title={collapsed() ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed() ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed()}
            aria-controls="wsTree"
            onClick={() => layoutStore.toggleSidebar()}
            type="button"
          >
            <Show when={collapsed()} fallback={<IconChevronLeft size={13} />}>
              <IconChevronRight size={13} />
            </Show>
          </button>
          <span>Workspace</span>
        </div>
        <button
          class="icon-btn small"
          id="addWsBtn"
          title="Add workspace"
          aria-label="Add workspace"
          onClick={props.onCreateWorkspace}
          type="button"
        >
          <IconPlus size={11} />
        </button>
      </div>

      <div id="wsTree" class="ws-tree">
        <Show
          when={workspacesStore.workspaces().length > 0}
          fallback={
            <div class="sidebar-empty">
              <span>No workspaces yet</span>
              <button class="linkish" onClick={props.onCreateWorkspace} type="button">
                + Create workspace
              </button>
            </div>
          }
        >
          <For each={workspacesStore.workspaces()}>
            {(w) => {
              const isWsActive = () =>
                !workspacesStore.activeDocId() && w.id === workspacesStore.activeWorkspaceId();
              return (
                <div class="ws-group">
                  <div
                    class={`ws-row ${isWsActive() ? 'active' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleRowClick(w)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleRowClick(w);
                      }
                    }}
                  >
                    <span
                      class="ws-caret"
                      role="button"
                      tabIndex={0}
                      aria-expanded={w.expanded}
                      aria-label={w.expanded ? `Collapse ${w.name}` : `Expand ${w.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void workspacesStore.toggleWorkspaceExpand(w.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          void workspacesStore.toggleWorkspaceExpand(w.id);
                        }
                      }}
                    >
                      {w.expanded ? '▾' : '▸'}
                    </span>
                    <span class="ws-name">{w.name}</span>
                    <div class="ws-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        class="ws-action-btn"
                        title={`Add LaTeX Doc to ${w.name}`}
                        aria-label={`Add LaTeX Doc to ${w.name}`}
                        onClick={() => props.onAddLatexToWorkspace(w.id)}
                        type="button"
                      >
                        <IconLatex size={12} />
                      </button>
                      <button
                        class="ws-action-btn"
                        title={`Add PDF to ${w.name}`}
                        aria-label={`Add PDF to ${w.name}`}
                        onClick={() => props.onAddPdfToWorkspace(w.id)}
                        type="button"
                      >
                        <IconPlus size={12} />
                      </button>
                      <button
                        class="ws-action-btn ws-delete"
                        title={`Delete workspace "${w.name}"`}
                        aria-label={`Delete workspace "${w.name}"`}
                        onClick={() => props.onDeleteWorkspace(w.id, w.name)}
                        type="button"
                      >
                        <IconTrash size={12} />
                      </button>
                    </div>
                  </div>

                  <Show when={w.expanded}>
                    <div class="ws-docs">
                      <Show when={w.docs.length === 0}>
                        <div class="ws-tree-empty-branch">
                          <span>No documents yet</span>
                        </div>
                      </Show>
                      <For each={w.docs}>
                        {(d) => {
                          const title = () => d.noteTitle || d.name;
                          const isDocActive = () => d.id === workspacesStore.activeDocId();
                          return (
                            <div
                              class={`doc-item-row ${isDocActive() ? 'active' : ''}`}
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                workspacesStore.setActiveWorkspaceId(w.id);
                                workspacesStore.setActiveDocId(d.id);
                                layoutStore.openPanel('viewer');
                              }}
                              onKeyDown={(e) => {
                                if (e.target !== e.currentTarget) return;
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  workspacesStore.setActiveWorkspaceId(w.id);
                                  workspacesStore.setActiveDocId(d.id);
                                  layoutStore.openPanel('viewer');
                                }
                              }}
                            >
                              <Show
                                when={d.docType === 'latex'}
                                fallback={<IconDoc size={13} class="doc-icon" />}
                              >
                                <IconLatex size={13} class="doc-icon" />
                              </Show>
                              <span class="doc-label" title={d.name}>
                                {title()}
                              </span>
                              <button
                                class="doc-delete-btn"
                                title={`Delete "${title()}"`}
                                aria-label={`Delete "${title()}"`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  props.onDeleteDoc(d.id, title());
                                }}
                                type="button"
                              >
                                <IconTrash size={11} />
                              </button>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </Show>
      </div>
    </aside>
  );
}
