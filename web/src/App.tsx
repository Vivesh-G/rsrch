import { createEffect, createSignal, For, onMount, Show, type JSX } from 'solid-js';
import { AssetsPanel } from './components/AssetsPanel';
import { BibtexPanel } from './components/BibtexPanel';
import { ChatPanel } from './components/ChatPanel';
import { IconBook, IconChat, IconClose, IconDoc, IconPencil } from './components/Icons';
import { Modal } from './components/Modal';
import { MobileDesktopGate } from './components/MobileDesktopGate';
import { NotesPanel } from './components/NotesPanel';
import { PdfViewer } from './components/PdfViewer';
import { RightSidebar } from './components/RightSidebar';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { WorkspaceOverview } from './components/WorkspaceOverview';
import {
  chatStore, driverReady, initDriver, layoutStore, notesStore, settingsStore, workspacesStore,
  type PanelId,
} from './stores';

const SHORTCUTS: Array<[string, string]> = [
  ['Focus search', 'Ctrl + K'],
  ['Save active note / BibTeX', 'Ctrl + S'],
  ['Forward SyncTeX (LaTeX → PDF)', 'Ctrl + Enter'],
  ['Inverse SyncTeX (PDF → LaTeX)', 'Double-click PDF'],
  ['Close modal / search', 'Esc'],
];

function DockPanel(props: { id: string; title: string; closeLabel: string; onClose: () => void; children: JSX.Element }) {
  return (
    <aside class="notes full-panel" id={props.id}>
      <div class="notes-content">
        <div class="notes-head">
          <b class="fs-14">{props.title}</b>
          <button class="icon-btn small panel-close-btn" aria-label={props.closeLabel} onClick={props.onClose} type="button">
            <IconClose size={13} />
          </button>
        </div>
        {props.children}
      </div>
    </aside>
  );
}

export default function App() {
  let pdfInputRef: HTMLInputElement | undefined;
  let backupInputRef: HTMLInputElement | undefined;
  let uploadTargetWsId: string | null = null;

  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [shortcutsOpen, setShortcutsOpen] = createSignal(false);
  const [newWsOpen, setNewWsOpen] = createSignal(false);
  const [newWsName, setNewWsName] = createSignal('');
  const [deleteTarget, setDeleteTarget] = createSignal<{ kind: 'workspace' | 'doc'; id: string; label: string } | null>(null);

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
    if (docId && driverReady()) void notesStore.loadNote(docId);
  });

  const openPdfPicker = (wsId?: string) => {
    uploadTargetWsId = wsId ?? workspacesStore.activeWorkspaceId();
    pdfInputRef?.click();
  };

  const uploadPdfs = async (files: File[], wsId = workspacesStore.activeWorkspaceId()) => {
    if (!wsId || !files.length) return;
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
      (await workspacesStore.deleteWorkspace(target.id)).forEach(notesStore.evictDoc);
    } else {
      await workspacesStore.deleteDocument(target.id);
      notesStore.evictDoc(target.id);
    }
    setDeleteTarget(null);
  };

  const handleExportBackup = async () => {
    const copy = new Uint8Array(await settingsStore.exportBackup());
    const url = URL.createObjectURL(new Blob([copy.buffer], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `rsrch-backup-${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleImportBackup = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    await settingsStore.importBackup(new Uint8Array(await file.arrayBuffer()));
    await Promise.all([workspacesStore.loadWorkspaces(), chatStore.loadChats(), settingsStore.refreshHealth()]);
  };

  const startSidebarResize = (e: MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX, startW = layoutStore.sidebarWidth();
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: MouseEvent) => layoutStore.setSidebarWidth(startW + (ev.clientX - startX));
    const onUp = () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const renderPanel = (panelId: PanelId) => {
    switch (panelId) {
      case 'viewer':
        return (
          <section class="viewer">
            <Show
              when={workspacesStore.activeDoc()}
              fallback={
                <WorkspaceOverview
                  workspace={workspacesStore.activeWorkspace()}
                  onAddPdf={() => openPdfPicker()}
                  onDropFiles={(files) => void uploadPdfs(files)}
                  onSelectDoc={(wsId, docId) => { workspacesStore.setActiveWorkspaceId(wsId); workspacesStore.setActiveDocId(docId); }}
                  onDeleteDoc={(id, label) => setDeleteTarget({ kind: 'doc', id, label })}
                  onDeleteWorkspace={(id, label) => setDeleteTarget({ kind: 'workspace', id, label })}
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
        return <NotesPanel doc={workspacesStore.activeDoc()} onClose={() => layoutStore.closePanel('notes')} />;
      case 'chat':
        return <DockPanel id="chatPanel" title="AI Chat" closeLabel="Close AI Chat panel" onClose={() => layoutStore.closePanel('chat')}><ChatPanel /></DockPanel>;
      case 'assets':
        return <DockPanel id="assetsPanel" title="Workspace Assets" closeLabel="Close Assets panel" onClose={() => layoutStore.closePanel('assets')}><AssetsPanel /></DockPanel>;
      case 'bibtex':
        return <DockPanel id="bibtexPanel" title="BibTeX" closeLabel="Close BibTeX panel" onClose={() => layoutStore.closePanel('bibtex')}><BibtexPanel /></DockPanel>;
    }
  };

  return (
    <div class="app" id="app">
      <TopBar
        onNewDocument={() => openPdfPicker()}
        onSelectOverview={() => { workspacesStore.setActiveDocId(null); layoutStore.openPanel('viewer'); }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <input
        ref={pdfInputRef} type="file" accept=".pdf" multiple hidden
        onChange={(e) => {
          void uploadPdfs(Array.from(e.currentTarget.files ?? []), uploadTargetWsId ?? workspacesStore.activeWorkspaceId());
          e.currentTarget.value = '';
        }}
      />
      <input
        ref={backupInputRef} type="file" accept=".zip" hidden
        onChange={(e) => { void handleImportBackup(e.currentTarget.files); e.currentTarget.value = ''; }}
      />

      <div class={`main ${!layoutStore.sidebarOpen() ? 'sidebar-collapsed' : ''} ${layoutStore.rightSidebarCollapsed() ? 'right-sidebar-collapsed' : ''}`} id="main">
        <Sidebar
          onCreateWorkspace={() => setNewWsOpen(true)}
          onAddPdfToWorkspace={(wsId) => openPdfPicker(wsId)}
          onAddLatexToWorkspace={(wsId) => void handleNewLatex(wsId)}
          onDeleteWorkspace={(id, label) => setDeleteTarget({ kind: 'workspace', id, label })}
          onDeleteDoc={(id, label) => setDeleteTarget({ kind: 'doc', id, label })}
        />

        <div class="resizer" id="resizer1" role="separator" aria-orientation="vertical" aria-label="Resize workspace sidebar" onMouseDown={startSidebarResize} />

        <Show
          when={driverReady()}
          fallback={<div class="init-loading">Initializing local storage…</div>}
        >
          <Show
            when={layoutStore.visiblePanels().length > 0}
            fallback={
              <div class="all-panels-docked" id="allPanelsDocked">
                <div class="panel-empty-icon"><IconBook size={44} /></div>
                <h3>All panels are docked</h3>
                <p>Select any tool from the right sidebar to open PDF Viewer, AI Chat, or Notes.</p>
                <div class="docked-actions">
                  <button class="pill-btn add-btn" onClick={() => layoutStore.togglePanel('viewer')} type="button"><IconDoc size={13} /><span>Open PDF Viewer</span></button>
                  <button class="pill-btn" onClick={() => layoutStore.togglePanel('chat')} type="button"><IconChat size={13} /><span>Open AI Chat</span></button>
                  <button class="pill-btn" onClick={() => layoutStore.togglePanel('notes')} type="button"><IconPencil size={13} /><span>Open Notes</span></button>
                </div>
              </div>
            }
          >
            <div class="panels-row">
              <For each={layoutStore.visiblePanels()}>
                {(panelId) => <div class="panel-slot">{renderPanel(panelId)}</div>}
              </For>
            </div>
          </Show>
        </Show>

        <div class="resizer is-static" aria-hidden="true" />
        <RightSidebar />
      </div>

      <SettingsModal open={settingsOpen()} onClose={() => setSettingsOpen(false)} onExportBackup={() => void handleExportBackup()} onImportBackup={() => backupInputRef?.click()} />

      <Modal open={shortcutsOpen()} title="Keyboard Shortcuts" onClose={() => setShortcutsOpen(false)} maxWidth="440px">
        <div class="shortcuts-list">
          <For each={SHORTCUTS}>
            {([label, keys]) => <div class="row-between"><span>{label}</span><kbd>{keys}</kbd></div>}
          </For>
        </div>
      </Modal>

      <Modal open={newWsOpen()} title="New Workspace" onClose={() => setNewWsOpen(false)} onEnter={() => void handleCreateWorkspace()} maxWidth="380px">
        <div class="form-stack">
          <input class="field-input" type="text" placeholder="e.g. Literature Review" aria-label="Workspace name" value={newWsName()} onInput={(e) => setNewWsName(e.currentTarget.value)} />
          <div class="row-end row-gap-8">
            <button type="button" class="modal-btn secondary" onClick={() => setNewWsOpen(false)}>Cancel</button>
            <button type="button" class="modal-btn primary" disabled={!newWsName().trim()} onClick={() => void handleCreateWorkspace()}>Create</button>
          </div>
        </div>
      </Modal>

      <Modal open={deleteTarget() !== null} title={deleteTarget()?.kind === 'workspace' ? 'Delete Workspace' : 'Delete Document'} role="alertdialog" onClose={() => setDeleteTarget(null)} maxWidth="380px">
        <div class="form-stack">
          <p class="m-0 fs-13">Permanently delete <strong>{deleteTarget()?.label}</strong> from local storage?</p>
          <div class="row-end row-gap-8">
            <button type="button" class="modal-btn secondary" onClick={() => setDeleteTarget(null)}>Cancel</button>
            <button type="button" class="modal-btn danger" onClick={() => void handleConfirmDelete()}>Delete</button>
          </div>
        </div>
      </Modal>

      <MobileDesktopGate />
    </div>
  );
}
