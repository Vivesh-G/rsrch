import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { exportBackupZip, importBackupZip } from '../src/core/backup';
import { RsrchDatabase } from '../src/core/db';

function freshDb() {
  return new RsrchDatabase(`test_db_${Math.random().toString(36).slice(2)}`);
}

describe('RsrchDatabase (IndexedDB)', () => {
  it('performs workspace, document, note, asset, and cascade delete operations', async () => {
    const db = freshDb();
    const ws = await db.createWorkspace('Quantum ML');
    expect(ws.name).toBe('Quantum ML');
    expect(ws.docs).toEqual([]);

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    const doc = await db.createDocument({
      workspaceId: ws.id,
      name: 'paper.pdf',
      docType: 'pdf',
      pdfBlob: new Blob([pdfBytes], { type: 'application/pdf' }),
      initialNote: '# Summary\nKey finding.',
    });

    await db.saveWorkspaceAsset(
      ws.id,
      'figures/plot.png',
      new Uint8Array([1, 2, 3, 4]),
      'image/png',
    );
    await db.replaceDocumentChunks(doc.id, ws.id, [
      { page: 1, section: '1. Intro', text: 'Quantum circuits scale exponentially.' },
    ]);

    const loadedWs = await db.getWorkspace(ws.id);
    expect(loadedWs?.docs).toHaveLength(1);
    expect((await db.getNote(doc.id))?.content).toContain('Key finding');
    expect((await db.getPdfBlob(doc.id))?.size).toBe(5);
    expect(await db.listWorkspaceAssets(ws.id)).toHaveLength(1);
    expect(await db.getDocumentChunks(doc.id)).toHaveLength(1);

    // Cascade delete workspace cleans docs, blobs, notes, assets, and chunks
    const deletedDocIds = await db.deleteWorkspace(ws.id);
    expect(deletedDocIds).toEqual([doc.id]);
    expect(await db.getWorkspace(ws.id)).toBeNull();
    expect(await db.getDocument(doc.id)).toBeNull();
    expect(await db.getPdfBlob(doc.id)).toBeNull();
    expect(await db.getNote(doc.id)).toBeNull();
    expect(await db.listWorkspaceAssets(ws.id)).toEqual([]);
    expect(await db.getDocumentChunks(doc.id)).toEqual([]);
  });

  it('rejects path traversal in workspace assets', async () => {
    const db = freshDb();
    const ws = await db.createWorkspace('Sec');
    await expect(
      db.saveWorkspaceAsset(ws.id, '../evil.tex', new Uint8Array([1])),
    ).rejects.toThrow(/Invalid asset path/);
  });

  it('exports and restores a complete .zip backup without leaking API key', async () => {
    const db = freshDb();
    await db.saveSettings({ userName: 'Ada', geminiApiKey: 'AIzaSecretKey123' });
    const ws = await db.createWorkspace('Research');
    const doc = await db.createDocument({
      workspaceId: ws.id,
      name: 'attention.pdf',
      docType: 'pdf',
      pdfBlob: new Blob([new Uint8Array([10, 20, 30, 40])], { type: 'application/pdf' }),
      initialNote: 'Self-attention notes',
    });
    await db.saveWorkspaceAsset(
      ws.id,
      'references.bib',
      new TextEncoder().encode('@article{vaswani2017}'),
      'application/x-bibtex',
    );

    const zipBytes = await exportBackupZip(db);
    expect(zipBytes.byteLength).toBeGreaterThan(50);

    // Restore into a fresh DB that has its own API key
    const targetDb = freshDb();
    await targetDb.saveSettings({ geminiApiKey: 'AIzaBrowserLocalKey' });
    const summary = await importBackupZip(targetDb, zipBytes);

    expect(summary).toEqual({
      workspaces: 1,
      documents: 1,
      pdfs: 1,
      assets: 1,
      notes: 1,
      chats: 0,
    });

    const restoredSettings = await targetDb.getSettings();
    expect(restoredSettings.userName).toBe('Ada');
    // Preserves browser-local key, never imported from backup
    expect(restoredSettings.geminiApiKey).toBe('AIzaBrowserLocalKey');

    const restoredBlob = await targetDb.getPdfBlob(doc.id);
    expect(restoredBlob).not.toBeNull();
    expect(new Uint8Array(await restoredBlob!.arrayBuffer())).toEqual(
      new Uint8Array([10, 20, 30, 40]),
    );

    const restoredBib = await targetDb.getWorkspaceAsset(ws.id, 'references.bib');
    expect(new TextDecoder().decode(restoredBib!.data)).toBe('@article{vaswani2017}');
  });
});
