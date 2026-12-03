import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings, type AssetRecord, type ChatMessage, type ChatSession,
  type DocumentChunk, type DocumentRecord, type DocType, type NoteRecord,
  type PdfBlobRecord, type StorageHealth, type Workspace, type WorkspaceWithDocs,
} from './types';

export const DB_NAME = 'rsrch-db';
export const DB_VERSION = 1;

export interface RsrchDBSchema extends DBSchema {
  workspaces: { key: string; value: Workspace };
  documents: { key: string; value: DocumentRecord; indexes: { 'by-workspace': string } };
  pdf_blobs: { key: string; value: PdfBlobRecord };
  notes: { key: string; value: NoteRecord };
  assets: { key: string; value: AssetRecord; indexes: { 'by-workspace': string } };
  chunks: { key: string; value: DocumentChunk; indexes: { 'by-doc': string; 'by-workspace': string } };
  chats: { key: string; value: ChatSession };
  messages: { key: string; value: ChatMessage; indexes: { 'by-chat': string } };
  settings: { key: string; value: { key: string; value: AppSettings } };
}

const ALL_STORES = [
  'workspaces', 'documents', 'pdf_blobs', 'notes', 'assets', 'chunks', 'chats', 'messages', 'settings',
] as const;
type StoreName = (typeof ALL_STORES)[number];
const STORE_SPECS: Array<[StoreName, string, Array<[string, string]>?]> = [
  ['workspaces', 'id'],
  ['documents', 'id', [['by-workspace', 'workspaceId']]],
  ['pdf_blobs', 'docId'],
  ['notes', 'docId'],
  ['assets', 'key', [['by-workspace', 'workspaceId']]],
  ['chunks', 'id', [['by-doc', 'docId'], ['by-workspace', 'workspaceId']]],
  ['chats', 'id'],
  ['messages', 'id', [['by-chat', 'chatId']]],
  ['settings', 'key'],
];

const nowIso = () => new Date().toISOString();

export function generateId(prefix: string): string {
  const raw = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  return `${prefix}_${raw.slice(0, 12)}`;
}

export function normalizeAssetPath(rawPath: string): string {
  const parts = rawPath.replace(/\\/g, '/').split('/').map((p) => p.trim()).filter((p) => p && p !== '.');
  if (!parts.length || parts.some((p) => p === '..' || /^[a-zA-Z]:$/.test(p))) {
    throw new Error(`Invalid asset path: "${rawPath}"`);
  }
  return parts.join('/');
}

async function deleteByIndex(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store: { index(name: any): { getAllKeys(q: any): Promise<any[]> }; delete(k: any): Promise<void> },
  indexName: string,
  value: string,
): Promise<void> {
  for (const key of await store.index(indexName).getAllKeys(value)) {
    await store.delete(key);
  }
}

export class RsrchDatabase {
  private dbPromise: Promise<IDBPDatabase<RsrchDBSchema>> | null = null;
  private persistRequested = false;

  constructor(private readonly dbName: string = DB_NAME) {}

  open(): Promise<IDBPDatabase<RsrchDBSchema>> {
    return (this.dbPromise ??= openDB<RsrchDBSchema>(this.dbName, DB_VERSION, {
      upgrade(db) {
        for (const [name, keyPath, indexes] of STORE_SPECS) {
          if (db.objectStoreNames.contains(name)) continue;
          const store = db.createObjectStore(name, { keyPath });
          for (const [idxName, idxPath] of indexes ?? []) {
            (store as unknown as { createIndex(n: string, p: string): void }).createIndex(idxName, idxPath);
          }
        }
      },
    }));
  }

  async requestPersistentStorage(): Promise<boolean> {
    if (this.persistRequested) return this.isPersisted();
    this.persistRequested = true;
    try { return (await navigator?.storage?.persist?.()) ?? false; } catch { return false; }
  }

  async isPersisted(): Promise<boolean> {
    try { return (await navigator?.storage?.persisted?.()) ?? false; } catch { return false; }
  }

  async getHealth(latexEngineReady = false): Promise<StorageHealth> {
    let indexedDbOk = false;
    try { await this.open(); indexedDbOk = true; } catch { /* ignore */ }
    let quotaBytes: number | null = null;
    let usageBytes: number | null = null;
    try {
      const est = await navigator?.storage?.estimate?.();
      quotaBytes = est?.quota ?? null;
      usageBytes = est?.usage ?? null;
    } catch { /* ignore */ }
    return {
      indexedDbOk, persisted: await this.isPersisted(), quotaBytes, usageBytes,
      latexEngineReady, defaultModel: DEFAULT_APP_SETTINGS.geminiModel,
    };
  }

  // --- Workspaces ---

  async listWorkspaces(): Promise<WorkspaceWithDocs[]> {
    const db = await this.open();
    const [workspaces, docs] = await Promise.all([db.getAll('workspaces'), db.getAll('documents')]);
    const byWs = new Map<string, DocumentRecord[]>();
    for (const d of docs) (byWs.get(d.workspaceId) ?? byWs.set(d.workspaceId, []).get(d.workspaceId)!).push(d);
    return workspaces
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((ws) => ({
        ...ws,
        docs: (byWs.get(ws.id) ?? []).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      }));
  }

  async getWorkspace(id: string): Promise<WorkspaceWithDocs | null> {
    const db = await this.open();
    const ws = await db.get('workspaces', id);
    if (!ws) return null;
    const docs = (await db.getAllFromIndex('documents', 'by-workspace', id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ...ws, docs };
  }

  async createWorkspace(name: string, id?: string): Promise<WorkspaceWithDocs> {
    await this.requestPersistentStorage();
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Workspace name cannot be empty');
    const now = nowIso();
    const ws: Workspace = { id: id ?? generateId('ws'), name: trimmed, expanded: true, createdAt: now, updatedAt: now };
    await (await this.open()).put('workspaces', ws);
    return { ...ws, docs: [] };
  }

  async updateWorkspace(id: string, patch: { name?: string; expanded?: boolean }): Promise<WorkspaceWithDocs | null> {
    const db = await this.open();
    const existing = await db.get('workspaces', id);
    if (!existing) return null;
    const updated: Workspace = {
      ...existing,
      name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
      expanded: patch.expanded ?? existing.expanded,
      updatedAt: nowIso(),
    };
    await db.put('workspaces', updated);
    const docs = (await db.getAllFromIndex('documents', 'by-workspace', id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ...updated, docs };
  }

  async deleteWorkspace(id: string): Promise<string[]> {
    const db = await this.open();
    const docIds = (await db.getAllFromIndex('documents', 'by-workspace', id)).map((d) => d.id);
    const tx = db.transaction(['workspaces', 'documents', 'pdf_blobs', 'notes', 'assets', 'chunks'], 'readwrite');
    await tx.objectStore('workspaces').delete(id);
    for (const docId of docIds) {
      await Promise.all([
        tx.objectStore('documents').delete(docId),
        tx.objectStore('pdf_blobs').delete(docId),
        tx.objectStore('notes').delete(docId),
      ]);
    }
    await deleteByIndex(tx.objectStore('assets'), 'by-workspace', id);
    await deleteByIndex(tx.objectStore('chunks'), 'by-workspace', id);
    await tx.done;
    return docIds;
  }

  // --- Documents, PDFs & Notes ---

  async getDocument(docId: string): Promise<DocumentRecord | null> {
    return (await (await this.open()).get('documents', docId)) ?? null;
  }
  async listAllDocuments(): Promise<DocumentRecord[]> { return (await this.open()).getAll('documents'); }

  async createDocument(params: {
    id?: string; workspaceId: string; name: string; docType: DocType; tag?: string;
    noteTitle?: string | null; pageCount?: number; sizeBytes?: number; pdfBlob?: Blob; initialNote?: string;
  }): Promise<DocumentRecord> {
    await this.requestPersistentStorage();
    const db = await this.open();
    if (!(await db.get('workspaces', params.workspaceId))) {
      throw new Error(`Workspace not found: ${params.workspaceId}`);
    }
    const cleanName = params.name.trim();
    if (!cleanName) throw new Error('Document name cannot be empty');
    const now = nowIso();
    const docId = params.id ?? generateId('doc');
    const record: DocumentRecord = {
      id: docId, workspaceId: params.workspaceId, name: cleanName, docType: params.docType,
      tag: params.tag ?? (params.docType === 'latex' ? 'LaTeX' : 'Uploaded'),
      noteTitle: params.noteTitle !== undefined ? params.noteTitle : cleanName.replace(/\.(pdf|tex)$/i, '').slice(0, 255),
      pageCount: params.pageCount ?? 0,
      sizeBytes: params.sizeBytes ?? params.pdfBlob?.size ?? 0,
      chunksIndexed: params.docType === 'latex',
      createdAt: now, updatedAt: now,
    };
    const tx = db.transaction(['documents', 'pdf_blobs', 'notes'], 'readwrite');
    await tx.objectStore('documents').put(record);
    if (params.pdfBlob) {
      await tx.objectStore('pdf_blobs').put({
        docId, blob: params.pdfBlob, mimeType: params.pdfBlob.type || 'application/pdf', updatedAt: now,
      });
    }
    if (params.initialNote !== undefined) {
      await tx.objectStore('notes').put({ docId, content: params.initialNote, updatedAt: now });
    }
    await tx.done;
    return record;
  }

  async updateDocument(
    docId: string,
    patch: Partial<Pick<DocumentRecord, 'name' | 'tag' | 'noteTitle' | 'pageCount' | 'sizeBytes' | 'chunksIndexed'>>,
  ): Promise<DocumentRecord | null> {
    const db = await this.open();
    const existing = await db.get('documents', docId);
    if (!existing) return null;
    const updated: DocumentRecord = { ...existing, ...patch, updatedAt: nowIso() };
    await db.put('documents', updated);
    return updated;
  }

  async deleteDocument(docId: string): Promise<boolean> {
    const db = await this.open();
    if (!(await db.get('documents', docId))) return false;
    const tx = db.transaction(['documents', 'pdf_blobs', 'notes', 'chunks'], 'readwrite');
    await Promise.all([
      tx.objectStore('documents').delete(docId),
      tx.objectStore('pdf_blobs').delete(docId),
      tx.objectStore('notes').delete(docId),
      deleteByIndex(tx.objectStore('chunks'), 'by-doc', docId),
    ]);
    await tx.done;
    return true;
  }

  async getPdfBlob(docId: string): Promise<Blob | null> {
    return (await (await this.open()).get('pdf_blobs', docId))?.blob ?? null;
  }
  async savePdfBlob(docId: string, blob: Blob): Promise<void> {
    await (await this.open()).put('pdf_blobs', {
      docId, blob, mimeType: blob.type || 'application/pdf', updatedAt: nowIso(),
    });
  }

  async getNote(docId: string): Promise<NoteRecord | null> {
    return (await (await this.open()).get('notes', docId)) ?? null;
  }
  async listAllNotes(): Promise<NoteRecord[]> { return (await this.open()).getAll('notes'); }
  async saveNote(docId: string, content: string): Promise<NoteRecord> {
    const record: NoteRecord = { docId, content, updatedAt: nowIso() };
    await (await this.open()).put('notes', record);
    return record;
  }

  // --- Workspace Assets ---

  async listWorkspaceAssets(workspaceId: string): Promise<AssetRecord[]> {
    return (await (await this.open()).getAllFromIndex('assets', 'by-workspace', workspaceId))
      .sort((a, b) => a.path.localeCompare(b.path));
  }
  async getWorkspaceAsset(workspaceId: string, rawPath: string): Promise<AssetRecord | null> {
    return (await (await this.open()).get('assets', `${workspaceId}/${normalizeAssetPath(rawPath)}`)) ?? null;
  }
  async saveWorkspaceAsset(
    workspaceId: string, rawPath: string, data: Uint8Array, mimeType = 'application/octet-stream',
  ): Promise<AssetRecord> {
    const path = normalizeAssetPath(rawPath);
    const record: AssetRecord = {
      key: `${workspaceId}/${path}`, workspaceId, path, mimeType,
      sizeBytes: data.byteLength, data, updatedAt: nowIso(),
    };
    await (await this.open()).put('assets', record);
    return record;
  }
  async deleteWorkspaceAsset(workspaceId: string, rawPath: string): Promise<boolean> {
    const db = await this.open();
    const key = `${workspaceId}/${normalizeAssetPath(rawPath)}`;
    if (!(await db.get('assets', key))) return false;
    await db.delete('assets', key);
    return true;
  }

  // --- Document Chunks ---

  async replaceDocumentChunks(
    docId: string, workspaceId: string,
    chunks: Array<{ page: number; section: string | null; text: string }>,
  ): Promise<DocumentChunk[]> {
    const db = await this.open();
    const tx = db.transaction(['chunks', 'documents'], 'readwrite');
    const chunkStore = tx.objectStore('chunks');
    await deleteByIndex(chunkStore, 'by-doc', docId);
    const stored: DocumentChunk[] = chunks.map((c, idx) => ({
      id: `${docId}::${idx}`, docId, workspaceId, chunkIndex: idx,
      page: c.page, section: c.section, text: c.text,
    }));
    for (const row of stored) await chunkStore.put(row);
    const doc = await tx.objectStore('documents').get(docId);
    if (doc) await tx.objectStore('documents').put({ ...doc, chunksIndexed: true, updatedAt: nowIso() });
    await tx.done;
    return stored;
  }
  async getDocumentChunks(docId: string): Promise<DocumentChunk[]> {
    return (await (await this.open()).getAllFromIndex('chunks', 'by-doc', docId))
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
  }
  async listAllChunks(): Promise<DocumentChunk[]> { return (await this.open()).getAll('chunks'); }

  // --- Chats & Messages ---

  async listChats(): Promise<ChatSession[]> {
    return (await (await this.open()).getAll('chats')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async createChat(params: { title?: string; originDocId?: string | null } = {}): Promise<ChatSession> {
    const db = await this.open();
    const now = nowIso();
    const doc = params.originDocId ? await db.get('documents', params.originDocId) : undefined;
    const session: ChatSession = {
      id: generateId('chat'), title: params.title?.trim() || 'New Chat',
      originDocId: params.originDocId ?? null, originTitle: doc ? doc.noteTitle || doc.name : null,
      createdAt: now, updatedAt: now,
    };
    await db.put('chats', session);
    return session;
  }
  async deleteChat(chatId: string): Promise<boolean> {
    const db = await this.open();
    if (!(await db.get('chats', chatId))) return false;
    const tx = db.transaction(['chats', 'messages'], 'readwrite');
    await tx.objectStore('chats').delete(chatId);
    await deleteByIndex(tx.objectStore('messages'), 'by-chat', chatId);
    await tx.done;
    return true;
  }
  async getChatMessages(chatId: string, limit = 200): Promise<ChatMessage[]> {
    const rows = (await (await this.open()).getAllFromIndex('messages', 'by-chat', chatId))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return limit > 0 && rows.length > limit ? rows.slice(-limit) : rows;
  }
  async addChatMessage(params: {
    chatId: string; role: 'user' | 'assistant'; content: string;
    citedPages?: number[]; codePatch?: string | null; actionType?: string | null;
  }): Promise<ChatMessage> {
    const db = await this.open();
    const now = nowIso();
    const msg: ChatMessage = {
      id: generateId('msg'), chatId: params.chatId, role: params.role, content: params.content,
      citedPages: params.citedPages ?? [], codePatch: params.codePatch ?? null,
      actionType: params.actionType ?? null, createdAt: now,
    };
    const tx = db.transaction(['messages', 'chats'], 'readwrite');
    await tx.objectStore('messages').put(msg);
    const chat = await tx.objectStore('chats').get(params.chatId);
    if (chat) await tx.objectStore('chats').put({ ...chat, updatedAt: now });
    await tx.done;
    return msg;
  }

  // --- Settings & Clear ---

  async getSettings(): Promise<AppSettings> {
    const row = await (await this.open()).get('settings', 'app');
    return { ...DEFAULT_APP_SETTINGS, ...(row?.value ?? {}) };
  }
  async saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const merged: AppSettings = { ...(await this.getSettings()), ...patch };
    await (await this.open()).put('settings', { key: 'app', value: merged });
    return merged;
  }
  async clearAll(): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([...ALL_STORES], 'readwrite');
    await Promise.all(ALL_STORES.map((s) => tx.objectStore(s).clear()));
    await tx.done;
  }
}
