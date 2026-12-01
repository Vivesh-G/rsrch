import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { RsrchDatabase } from './db';
import type {
  AppSettings,
  ChatMessage,
  ChatSession,
  DocumentChunk,
  DocumentRecord,
  NoteRecord,
  Workspace,
} from './types';

export interface BackupManifest {
  format: 'rsrch-backup';
  version: 1;
  exportedAt: string;
  workspaces: Workspace[];
  documents: DocumentRecord[];
  notes: NoteRecord[];
  chunks: DocumentChunk[];
  chats: ChatSession[];
  messages: ChatMessage[];
  settings?: Omit<AppSettings, 'geminiApiKey'>;
  pdfs: Array<{ docId: string; mimeType: string; zipPath: string }>;
  assets: Array<{
    key: string;
    workspaceId: string;
    path: string;
    mimeType: string;
    zipPath: string;
  }>;
}

export interface RestoreSummary {
  workspaces: number;
  documents: number;
  pdfs: number;
  assets: number;
  notes: number;
  chats: number;
}

/**
 * Export the entire IndexedDB workspace state (including raw PDF blobs and
 * workspace assets, excluding the user's Gemini API key) into a portable .zip.
 */
export async function exportBackupZip(db: RsrchDatabase): Promise<Uint8Array> {
  const idb = await db.open();
  const [
    workspaces,
    documents,
    pdfBlobs,
    notes,
    assets,
    chunks,
    chats,
    messages,
    settings,
  ] = await Promise.all([
    idb.getAll('workspaces'),
    idb.getAll('documents'),
    idb.getAll('pdf_blobs'),
    idb.getAll('notes'),
    idb.getAll('assets'),
    idb.getAll('chunks'),
    idb.getAll('chats'),
    idb.getAll('messages'),
    db.getSettings(),
  ]);

  const { geminiApiKey: _omitKey, ...safeSettings } = settings;
  void _omitKey;

  const files: Zippable = {};
  const pdfManifest: BackupManifest['pdfs'] = [];
  const assetManifest: BackupManifest['assets'] = [];

  const docTypeById = new Map(documents.map((d) => [d.id, d.docType]));
  for (const row of pdfBlobs) {
    // Skip compiled LaTeX PDFs — .tex source + assets are already backed up and recompile cleanly
    if (docTypeById.get(row.docId) === 'latex') continue;
    const zipPath = `pdfs/${row.docId}.pdf`;
    const buf = await row.blob.arrayBuffer();
    // PDFs are already compressed; store at level 0 for speed
    files[zipPath] = [new Uint8Array(buf), { level: 0 }];
    pdfManifest.push({ docId: row.docId, mimeType: row.mimeType, zipPath });
  }

  for (const asset of assets) {
    const zipPath = `assets/${asset.workspaceId}/${asset.path}`;
    files[zipPath] = [asset.data, { level: 0 }];
    assetManifest.push({
      key: asset.key,
      workspaceId: asset.workspaceId,
      path: asset.path,
      mimeType: asset.mimeType,
      zipPath,
    });
  }

  const manifest: BackupManifest = {
    format: 'rsrch-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    workspaces,
    documents,
    notes,
    chunks,
    chats,
    messages,
    settings: safeSettings,
    pdfs: pdfManifest,
    assets: assetManifest,
  };

  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(files, { level: 6 });
}

/**
 * Restore a .zip archive created by `exportBackupZip` into IndexedDB.
 * Preserves the current browser's `geminiApiKey` so users don't have to re-enter it.
 */
export async function importBackupZip(
  db: RsrchDatabase,
  zipBytes: Uint8Array,
): Promise<RestoreSummary> {
  const entries = unzipSync(zipBytes);
  const manifestRaw = entries['manifest.json'];
  if (!manifestRaw) {
    throw new Error('Invalid backup archive: missing manifest.json');
  }

  const manifest = JSON.parse(strFromU8(manifestRaw)) as BackupManifest;
  if (manifest.format !== 'rsrch-backup' || manifest.version !== 1) {
    throw new Error(`Unsupported backup format: ${String(manifest.format)} v${String(manifest.version)}`);
  }

  const existingSettings = await db.getSettings();
  await db.clearAll();

  const idb = await db.open();
  const tx = idb.transaction(
    [
      'workspaces',
      'documents',
      'pdf_blobs',
      'notes',
      'assets',
      'chunks',
      'chats',
      'messages',
      'settings',
    ],
    'readwrite',
  );

  for (const ws of manifest.workspaces) {
    await tx.objectStore('workspaces').put(ws);
  }
  for (const doc of manifest.documents) {
    await tx.objectStore('documents').put(doc);
  }
  for (const note of manifest.notes) {
    await tx.objectStore('notes').put(note);
  }
  for (const chunk of manifest.chunks) {
    await tx.objectStore('chunks').put(chunk);
  }
  for (const chat of manifest.chats) {
    await tx.objectStore('chats').put(chat);
  }
  for (const msg of manifest.messages) {
    await tx.objectStore('messages').put(msg);
  }

  const now = new Date().toISOString();
  let restoredPdfs = 0;
  for (const pdfEntry of manifest.pdfs) {
    const bytes = entries[pdfEntry.zipPath];
    if (!bytes) continue;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await tx.objectStore('pdf_blobs').put({
      docId: pdfEntry.docId,
      blob: new Blob([copy.buffer], { type: pdfEntry.mimeType || 'application/pdf' }),
      mimeType: pdfEntry.mimeType || 'application/pdf',
      updatedAt: now,
    });
    restoredPdfs += 1;
  }

  let restoredAssets = 0;
  for (const assetEntry of manifest.assets) {
    const bytes = entries[assetEntry.zipPath];
    if (!bytes) continue;
    await tx.objectStore('assets').put({
      key: assetEntry.key,
      workspaceId: assetEntry.workspaceId,
      path: assetEntry.path,
      mimeType: assetEntry.mimeType,
      sizeBytes: bytes.byteLength,
      data: bytes,
      updatedAt: now,
    });
    restoredAssets += 1;
  }

  if (manifest.settings) {
    await tx.objectStore('settings').put({
      key: 'app',
      value: {
        ...existingSettings,
        ...manifest.settings,
        geminiApiKey: existingSettings.geminiApiKey,
      },
    });
  }

  await tx.done;

  return {
    workspaces: manifest.workspaces.length,
    documents: manifest.documents.length,
    pdfs: restoredPdfs,
    assets: restoredAssets,
    notes: manifest.notes.length,
    chats: manifest.chats.length,
  };
}
