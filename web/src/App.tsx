import { createEffect, createSignal, For, onMount, Show } from 'solid-js';
import { AssetsPanel } from './components/AssetsPanel';
import { BibtexPanel } from './components/BibtexPanel';
import { ChatPanel } from './components/ChatPanel';
import { IconBook, IconChat, IconClose, IconDoc, IconPencil } from './components/Icons';
import { Modal } from './components/Modal';
import { NotesPanel } from './components/NotesPanel';
import { PdfViewer } from './components/PdfViewer';
import { RightSidebar } from './components/RightSidebar';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { WorkspaceOverview } from './components/WorkspaceOverview';
import {
  chatStore,
  driverReady,
  initDriver,
  layoutStore,
  notesStore,
  settingsStore,
  workspacesStore,
  type PanelId,
} from './stores';

export default function App() {
  let pdfInputRef: HTMLInputElement | undefined;
  let backupInputRef: HTMLInputElement | undefined;
  let uploadTargetWsId: string | null = null;

  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [shortcutsOpen, setShortcutsOpen] = createSignal(false);
  const [newWsOpen, setNewWsOpen] = createSignal(false);
  const [newWsName, setNewWsName] = createSignal('');
  const [deleteTarget, setDeleteTarget] = createSignal<
    { kind: 'workspace' | 'doc'; id: string; label: string } | null
  >(null);

  onMount(async () => {
    await initDriver();
    await Promise.all([
      settingsStore.loadSettings(),
      settingsStore.refreshHealth(),
      workspacesStore.loadWorkspaces(),
      chatStore.loadChats(),
    ]);
  });

  createEffect(() => {
    const docId = workspacesStore.activeDocId();
    if (docId && driverReady()) {
      void notesStore.loadNote(docId);
    }
  });

  const openPdfPicker = (wsId?: string) => {
    uploadTargetWsId = wsId ?? workspacesStore.activeWorkspaceId();
    pdfInputRef?.click();
  };

  const handleUploadPdfs = async (files: FileList | null) => {
    const wsId = uploadTargetWsId ?? workspacesStore.activeWorkspaceId();
    if (!wsId || !files || files.length === 0) return;
    await workspacesStore.uploadPdfFiles(wsId, Array.from(files));
    layoutStore.openPanel('viewer');
  };

  const handleDropFiles = async (files: File[]) => {
    const wsId = workspacesStore.activeWorkspaceId();
    if (!wsId || files.length === 0) return;
    await workspacesStore.uploadPdfFiles(wsId, files);
    layoutStore.openPanel('viewer');
  };

  const handleNewLatex = async (wsId?: string) => {
    const targetWs = wsId ?? workspacesStore.activeWorkspaceId();
    if (!targetWs) return;
    await workspacesStore.createLatexDoc(targetWs, `paper_${Date.now().toString(36)}.tex`);
    layoutStore.openPanel('notes');
  };

  const handleCreateWorkspace = async () => {
    const name = newWsName().trim();
    if (!name) return;
    await workspacesStore.createWorkspace(name);
    setNewWsName('');
    setNewWsOpen(false);
  };

  const handleConfirmDelete = async () => {
    const target = deleteTarget();
    if (!target) return;
    if (target.kind === 'workspace') {
      const deletedDocs = await workspacesStore.deleteWorkspace(target.id);
      for (const id of deletedDocs) notesStore.evictDoc(id);
    } else {
      await workspacesStore.deleteDocument(target.id);
      notesStore.evictDoc(target.id);
    }
    setDeleteTarget(null);
  };

  const handleExportBackup = async () => {
    const zipBytes = await settingsStore.exportBackup();
    const copy = new Uint8Array(zipBytes.byteLength);
    copy.set(zipBytes);
    const blob = new Blob([copy.buffer], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rsrch-backup-${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportBackup = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    await settingsStore.importBackup(bytes);
    await Promise.all([
      workspacesStore.loadWorkspaces(),
      chatStore.loadChats(),
      settingsStore.refreshHealth(),
    ]);
  };

  const renderPanel = (panelId: PanelId) => {
    switch (panelId) {
      case 'viewer':
        return (
          <section class="viewer" style={{ flex: 1, height: '100%', 'min-width': 0 }}>
            <Show
              when={workspacesStore.activeDoc()}
              fallback={
                <WorkspaceOverview
                  workspace={workspacesStore.activeWorkspace()}
                  onAddPdf={() => openPdfPicker()}
                  onDropFiles={(files) => void handleDropFiles(files)}
                  onSelectDoc={(wsId, docId) => {
                    workspacesStore.setActiveWorkspaceId(wsId);
                    workspacesStore.setActiveDocId(docId);
                  }}
                  onDeleteDoc={(id, label) => setDeleteTarget({ kind: 'doc', id, label })}
                  onDeleteWorkspace={(id, label) =>
                    setDeleteTarget({ kind: 'workspace', id, label })
                  }
                  onClose={() => layoutStore.closePanel('viewer')}
                />
              }
            >
              {(doc) => (
                <PdfViewer
                  doc={doc()}
                  onDeleteDoc={(id, label) => setDeleteTarget({ kind: 'doc', id, label })}
                  onClose={() => layoutStore.closePanel('viewer')}
                />
              )}
            </Show>
          </section>
        );
      case 'notes':
        return (
          <NotesPanel
            doc={workspacesStore.activeDoc()}
            onClose={() => layoutStore.closePanel('notes')}
          />
        );
      case 'chat':
        return (
          <aside class="notes" id="chatPanel" style={{ width: '100%', height: '100%' }}>
            <div class="notes-content" style={{ display: 'flex', 'flex-direction': 'column', height: '100%' }}>
              <div class="notes-head" style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', 'margin-bottom': '10px' }}>
                <b style={{ 'font-size': '14px' }}>AI Chat</b>
                <button
                  class="icon-btn small panel-close-btn"
                  aria-label="Close AI Chat panel"
                  onClick={() => layoutStore.closePanel('chat')}
                  type="button"
                >
                  <IconClose size={13} />
                </button>
              </div>
              <ChatPanel />
            </div>
          </aside>
        );
      case 'assets':
        return (
          <aside class="notes" id="assetsPanel" style={{ width: '100%', height: '100%' }}>
            <div class="notes-content" style={{ display: 'flex', 'flex-direction': 'column', height: '100%' }}>
              <div class="notes-head" style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', 'margin-bottom': '10px' }}>
                <b style={{ 'font-size': '14px' }}>Workspace Assets</b>
                <button
                  class="icon-btn small panel-close-btn"
                  aria-label="Close Assets panel"
                  onClick={() => layoutStore.closePanel('assets')}
                  type="button"
                >
                  <IconClose size={13} />
                </button>
              </div>
              <AssetsPanel />
            </div>
          </aside>
        );
      case 'bibtex':
        return (
          <aside class="notes" id="bibtexPanel" style={{ width: '100%', height: '100%' }}>
            <div class="notes-content" style={{ display: 'flex', 'flex-direction': 'column', height: '100%' }}>
              <div class="notes-head" style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', 'margin-bottom': '10px' }}>
                <b style={{ 'font-size': '14px' }}>BibTeX</b>
                <button
                  class="icon-btn small panel-close-btn"
                  aria-label="Close BibTeX panel"
                  onClick={() => layoutStore.closePanel('bibtex')}
                  type="button"
                >
                  <IconClose size={13} />
                </button>
              </div>
              <BibtexPanel />
            </div>
          </aside>
        );
    }
  };

  return (
    <div class="app" id="app">
      <TopBar
        onNewDocument={() => openPdfPicker()}
        onSelectOverview={() => {
          workspacesStore.setActiveDocId(null);
          layoutStore.openPanel('viewer');
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleUploadPdfs(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
      <input
        ref={backupInputRef}
        type="file"
        accept=".zip"
        style={{ display: 'none' }}
        onChange={(e) => {
          void handleImportBackup(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />

      <div
        class={`main ${!layoutStore.sidebarOpen() ? 'sidebar-collapsed' : ''} ${layoutStore.rightSidebarCollapsed() ? 'right-sidebar-collapsed' : ''}`}
        id="main"
        style={{ display: 'flex', 'flex-direction': 'row', width: '100%', overflow: 'hidden' }}
      >
        <Sidebar
          onCreateWorkspace={() => setNewWsOpen(true)}
          onAddPdfToWorkspace={(wsId) => openPdfPicker(wsId)}
          onAddLatexToWorkspace={(wsId) => void handleNewLatex(wsId)}
          onDeleteWorkspace={(id, label) => setDeleteTarget({ kind: 'workspace', id, label })}
          onDeleteDoc={(id, label) => setDeleteTarget({ kind: 'doc', id, label })}
        />

        <div
          class="resizer"
          id="resizer1"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize workspace sidebar"
          onMouseDown={(e) => {
            e.preventDefault();
            const startX = e.clientX;
            const startW = layoutStore.sidebarWidth();
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
            const onMove = (ev: MouseEvent) => {
              layoutStore.setSidebarWidth(startW + (ev.clientX - startX));
            };
            const onUp = () => {
              document.body.style.cursor = '';
              document.body.style.userSelect = '';
              window.removeEventListener('mousemove', onMove);
              window.removeEventListener('mouseup', onUp);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
          }}
        />

        <Show
          when={driverReady()}
          fallback={
            <div style={{ flex: 1, display: 'flex', 'align-items': 'center', 'justify-content': 'center', opacity: 0.7 }}>
              Initializing local storage…
            </div>
          }
        >
          <Show
            when={layoutStore.visiblePanels().length > 0}
            fallback={
              <div class="all-panels-docked" id="allPanelsDocked" style={{ flex: 1 }}>
                <div class="panel-empty-icon">
                  <IconBook size={44} />
                </div>
                <h3>All panels are docked</h3>
                <p>Select any tool from the right sidebar to open PDF Viewer, AI Chat, or Notes.</p>
                <div style={{ display: 'flex', gap: '8px', 'margin-top': '8px', 'flex-wrap': 'wrap', 'justify-content': 'center' }}>
                  <button class="pill-btn add-btn" onClick={() => layoutStore.togglePanel('viewer')} type="button">
                    <IconDoc size={13} />
                    <span>Open PDF Viewer</span>
                  </button>
                  <button class="pill-btn" onClick={() => layoutStore.togglePanel('chat')} type="button">
                    <IconChat size={13} />
                    <span>Open AI Chat</span>
                  </button>
                  <button class="pill-btn" onClick={() => layoutStore.togglePanel('notes')} type="button">
                    <IconPencil size={13} />
                    <span>Open Notes</span>
                  </button>
                </div>
              </div>
            }
          >
            <div style={{ display: 'flex', 'flex-direction': 'row', flex: 1, 'min-width': 0, height: '100%', gap: '8px' }}>
              <For each={layoutStore.visiblePanels()}>
                {(panelId) => (
                  <div style={{ flex: '1 1 0', 'min-width': 0, height: '100%', display: 'flex' }}>
                    {renderPanel(panelId)}
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>

        <div class="resizer" aria-hidden="true" style={{ 'pointer-events': 'none' }} />
        <RightSidebar />
      </div>

      <SettingsModal
        open={settingsOpen()}
        onClose={() => setSettingsOpen(false)}
        onExportBackup={() => void handleExportBackup()}
        onImportBackup={() => backupInputRef?.click()}
      />

      <Modal
        open={shortcutsOpen()}
        title="Keyboard Shortcuts"
        onClose={() => setShortcutsOpen(false)}
        maxWidth="440px"
      >
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '8px', 'font-size': '13px' }}>
          <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
            <span>Focus search</span><kbd>Ctrl + K</kbd>
          </div>
          <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
            <span>Save active note / BibTeX</span><kbd>Ctrl + S</kbd>
          </div>
          <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
            <span>Forward SyncTeX (LaTeX → PDF)</span><kbd>Ctrl + Enter</kbd>
          </div>
          <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
            <span>Inverse SyncTeX (PDF → LaTeX)</span><kbd>Double-click PDF</kbd>
          </div>
          <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
            <span>Close modal / search</span><kbd>Esc</kbd>
          </div>
        </div>
      </Modal>

      <Modal
        open={newWsOpen()}
        title="New Workspace"
        onClose={() => setNewWsOpen(false)}
        onEnter={() => void handleCreateWorkspace()}
        maxWidth="380px"
      >
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '12px' }}>
          <input
            type="text"
            placeholder="e.g. Literature Review"
            aria-label="Workspace name"
            value={newWsName()}
            onInput={(e) => setNewWsName(e.currentTarget.value)}
            style={{
              padding: '8px 10px',
              'border-radius': '6px',
              border: '1px solid var(--border)',
              background: 'var(--surface-2)',
              color: 'var(--ink)',
            }}
          />
          <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '8px' }}>
            <button type="button" class="modal-btn secondary" onClick={() => setNewWsOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              class="modal-btn primary"
              disabled={!newWsName().trim()}
              onClick={() => void handleCreateWorkspace()}
            >
              Create
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={deleteTarget() !== null}
        title={deleteTarget()?.kind === 'workspace' ? 'Delete Workspace' : 'Delete Document'}
        role="alertdialog"
        onClose={() => setDeleteTarget(null)}
        maxWidth="380px"
      >
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '14px' }}>
          <p style={{ margin: 0, 'font-size': '13px' }}>
            Permanently delete <strong>{deleteTarget()?.label}</strong> from local storage?
          </p>
          <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '8px' }}>
            <button type="button" class="modal-btn secondary" onClick={() => setDeleteTarget(null)}>
              Cancel
            </button>
            <button
              type="button"
              class="modal-btn danger"
              onClick={() => void handleConfirmDelete()}
            >
              Delete
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
