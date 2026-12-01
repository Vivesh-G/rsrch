import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { ClientStorageDriver } from '../src/core/storageDriver';
import { createLayoutStore } from '../src/stores/layoutStore';
import { createNotesStore } from '../src/stores/notesStore';
import { createSettingsStore } from '../src/stores/settingsStore';
import { createWorkspacesStore } from '../src/stores/workspacesStore';

function freshDriver() {
  return new ClientStorageDriver(`store_test_${Math.random().toString(36).slice(2)}`);
}

describe('SolidJS reactive stores', () => {
  it('hydrates workspaces, creates LaTeX doc, updates tags, and deletes cleanly', async () => {
    const driver = freshDriver();
    await driver.init();
    const wsStore = createWorkspacesStore(() => driver);

    await wsStore.loadWorkspaces();
    expect(wsStore.workspaces()).toHaveLength(1);
    const wsId = wsStore.activeWorkspaceId()!;

    const doc = await wsStore.createLatexDoc(wsId, 'draft', '\\section{Hello}');
    expect(wsStore.activeDoc()?.id).toBe(doc.id);
    expect(doc.name).toBe('draft.tex');

    await wsStore.updateDocumentTag(doc.id, 'In Progress');
    expect(wsStore.activeDoc()?.tag).toBe('In Progress');

    const ok = await wsStore.deleteDocument(doc.id);
    expect(ok).toBe(true);
    expect(wsStore.activeDoc()).toBeNull();
  });

  it('persists per-document notes without cross-doc loss on flushAllPending', async () => {
    const driver = freshDriver();
    await driver.init();
    const ws = await driver.createWorkspace('W');
    const d1 = await driver.createLatexDocument(ws.id, 'a.tex', 'initial A');
    const d2 = await driver.createLatexDocument(ws.id, 'b.tex', 'initial B');

    const nStore = createNotesStore(() => driver);
    await nStore.loadNote(d1.id);
    await nStore.loadNote(d2.id);

    nStore.updateNote(d1.id, 'edited A', 5000);
    nStore.updateNote(d2.id, 'edited B', 5000);
    await nStore.flushAllPending();

    expect((await driver.getNote(d1.id))?.content).toBe('edited A');
    expect((await driver.getNote(d2.id))?.content).toBe('edited B');
    expect(nStore.saveStatus()).toBe('saved');
  });

  it('moves panels relative to visible panels only', () => {
    const layout = createLayoutStore();
    // Default open panels: ['viewer', 'notes']; chat/assets/bibtex closed
    expect(layout.visiblePanels()).toEqual(['viewer', 'notes']);
    layout.movePanel('viewer', 1);
    expect(layout.visiblePanels()).toEqual(['notes', 'viewer']);
  });

  it('preserves geminiApiKey when resetting preferences', async () => {
    const driver = freshDriver();
    await driver.init();
    const sStore = createSettingsStore(() => driver);
    await sStore.updateSettings({
      userName: 'Marie',
      editorFontSize: 18,
      geminiApiKey: 'AIzaKeepMe',
    });

    await sStore.resetPreferences();
    expect(sStore.settings.userName).toBe('Researcher');
    expect(sStore.settings.editorFontSize).toBe(13);
    expect(sStore.settings.geminiApiKey).toBe('AIzaKeepMe');
  });
});
