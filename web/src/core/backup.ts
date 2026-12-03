import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { RsrchDatabase } from './db';
import type {
  AppSettings, ChatMessage, ChatSession, DocumentChunk, DocumentRecord, NoteRecord, Workspace,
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
  assets: Array<{ key: string; workspaceId: string; path: string; mimeType: string; zipPath: string }>;
}

export interface RestoreSummary {
  workspaces: number; documents: number; pdfs: number; assets: number; notes: number; chats: number;
}

const PLAIN_STORES = ['workspaces', 'documents', 'notes', 'chunks', 'chats', 'messages'] as const;

export async function exportBackupZip(db: RsrchDatabase): Promise<Uint8Array> {
  const idb = await db.open();
  const [workspaces, documents, pdfBlobs, notes, assets, chunks, chats, messages, settings] =
    await Promise.all([
      idb.getAll('workspaces'), idb.getAll('documents'), idb.getAll('pdf_blobs'),
      idb.getAll('notes'), idb.getAll('assets'), idb.getAll('chunks'),
      idb.getAll('chats'), idb.getAll('messages'), db.getSettings(),
    ]);

  const { geminiApiKey: _, ...safeSettings } = settings;
  void _;

  const files: Zippable = {};
  const pdfs: BackupManifest['pdfs'] = [];
  const assetManifest: BackupManifest['assets'] = [];
  const docTypeById = new Map(documents.map((d) => [d.id, d.docType]));

  for (const row of pdfBlobs) {
    if (docTypeById.get(row.docId) === 'latex') continue;
    const zipPath = `pdfs/${row.docId}.pdf`;
    files[zipPath] = [new Uint8Array(await row.blob.arrayBuffer()), { level: 0 }];
    pdfs.push({ docId: row.docId, mimeType: row.mimeType, zipPath });
  }
  for (const a of assets) {
    const zipPath = `assets/${a.workspaceId}/${a.path}`;
    files[zipPath] = [a.data, { level: 0 }];
    assetManifest.push({ key: a.key, workspaceId: a.workspaceId, path: a.path, mimeType: a.mimeType, zipPath });
  }

  const manifest: BackupManifest = {
    format: 'rsrch-backup', version: 1, exportedAt: new Date().toISOString(),
    workspaces, documents, notes, chunks, chats, messages, settings: safeSettings,
    pdfs, assets: assetManifest,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(files, { level: 6 });
}

export async function importBackupZip(db: RsrchDatabase, zipBytes: Uint8Array): Promise<RestoreSummary> {
  const entries = unzipSync(zipBytes);
  const manifestRaw = entries['manifest.json'];
  if (!manifestRaw) throw new Error('Invalid backup archive: missing manifest.json');

  const manifest = JSON.parse(strFromU8(manifestRaw)) as BackupManifest;
  if (manifest.format !== 'rsrch-backup' || manifest.version !== 1) {
    throw new Error(`Unsupported backup format: ${String(manifest.format)} v${String(manifest.version)}`);
  }

  const existingSettings = await db.getSettings();
  await db.clearAll();

  const idb = await db.open();
  const tx = idb.transaction([...PLAIN_STORES, 'pdf_blobs', 'assets', 'settings'], 'readwrite');
  for (const storeName of PLAIN_STORES) {
    const store = tx.objectStore(storeName);
    for (const item of manifest[storeName]) await store.put(item as never);
  }

  const now = new Date().toISOString();
  let pdfs = 0;
  for (const p of manifest.pdfs) {
    const bytes = entries[p.zipPath];
    if (!bytes) continue;
    const copy = new Uint8Array(bytes);
    await tx.objectStore('pdf_blobs').put({
      docId: p.docId, blob: new Blob([copy.buffer], { type: p.mimeType || 'application/pdf' }),
      mimeType: p.mimeType || 'application/pdf', updatedAt: now,
    });
    pdfs += 1;
  }

  let assets = 0;
  for (const a of manifest.assets) {
    const bytes = entries[a.zipPath];
    if (!bytes) continue;
    await tx.objectStore('assets').put({
      key: a.key, workspaceId: a.workspaceId, path: a.path, mimeType: a.mimeType,
      sizeBytes: bytes.byteLength, data: bytes, updatedAt: now,
    });
    assets += 1;
  }

  if (manifest.settings) {
    await tx.objectStore('settings').put({
      key: 'app',
      value: { ...existingSettings, ...manifest.settings, geminiApiKey: existingSettings.geminiApiKey },
    });
  }
  await tx.done;

  return {
    workspaces: manifest.workspaces.length, documents: manifest.documents.length,
    pdfs, assets, notes: manifest.notes.length, chats: manifest.chats.length,
  };
}
