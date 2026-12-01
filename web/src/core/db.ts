import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type AssetRecord,
  type ChatMessage,
  type ChatSession,
  type DocumentChunk,
  type DocumentRecord,
  type DocType,
  type NoteRecord,
  type PdfBlobRecord,
  type StorageHealth,
  type Workspace,
  type WorkspaceWithDocs,
} from './types';

export const DB_NAME = 'rsrch-db';
export const DB_VERSION = 1;

export interface RsrchDBSchema extends DBSchema {
  workspaces: {
    key: string;
    value: Workspace;
  };
  documents: {
    key: string;
    value: DocumentRecord;
    indexes: { 'by-workspace': string };
  };
  pdf_blobs: {
    key: string;
    value: PdfBlobRecord;
  };
  notes: {
    key: string;
    value: NoteRecord;
  };
  assets: {
    key: string;
    value: AssetRecord;
    indexes: { 'by-workspace': string };
  };
  chunks: {
    key: string;
    value: DocumentChunk;
    indexes: { 'by-doc': string; 'by-workspace': string };
  };
  chats: {
    key: string;
    value: ChatSession;
  };
  messages: {
    key: string;
    value: ChatMessage;
    indexes: { 'by-chat': string };
  };
  settings: {
    key: string;
    value: { key: string; value: AppSettings };
  };
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  return `${prefix}_${rand.slice(0, 12)}`;
}

export function normalizeAssetPath(rawPath: string): string {
  const parts = rawPath
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && p !== '.');

  if (parts.length === 0 || parts.some((p) => p === '..' || /^[a-zA-Z]:$/.test(p))) {
    throw new Error(`Invalid asset path: "${rawPath}"`);
  }
  return parts.join('/');
}

export class RsrchDatabase {
  private dbPromise: Promise<IDBPDatabase<RsrchDBSchema>> | null = null;
  private readonly dbName: string;
  private persistRequested = false;

  constructor(dbName: string = DB_NAME) {
    this.dbName = dbName;
  }

  async open(): Promise<IDBPDatabase<RsrchDBSchema>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<RsrchDBSchema>(this.dbName, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('workspaces')) {
            db.createObjectStore('workspaces', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('documents')) {
            const docStore = db.createObjectStore('documents', { keyPath: 'id' });
            docStore.createIndex('by-workspace', 'workspaceId');
          }
          if (!db.objectStoreNames.contains('pdf_blobs')) {
            db.createObjectStore('pdf_blobs', { keyPath: 'docId' });
          }
          if (!db.objectStoreNames.contains('notes')) {
            db.createObjectStore('notes', { keyPath: 'docId' });
          }
          if (!db.objectStoreNames.contains('assets')) {
            const assetStore = db.createObjectStore('assets', { keyPath: 'key' });
            assetStore.createIndex('by-workspace', 'workspaceId');
          }
          if (!db.objectStoreNames.contains('chunks')) {
            const chunkStore = db.createObjectStore('chunks', { keyPath: 'id' });
            chunkStore.createIndex('by-doc', 'docId');
            chunkStore.createIndex('by-workspace', 'workspaceId');
          }
          if (!db.objectStoreNames.contains('chats')) {
            db.createObjectStore('chats', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('messages')) {
            const msgStore = db.createObjectStore('messages', { keyPath: 'id' });
            msgStore.createIndex('by-chat', 'chatId');
          }
          if (!db.objectStoreNames.contains('settings')) {
            db.createObjectStore('settings', { keyPath: 'key' });
          }
        },
      });
    }
    return this.dbPromise;
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = null;
    }
  }

  async requestPersistentStorage(): Promise<boolean> {
    if (this.persistRequested) {
      return this.isPersisted();
    }
    this.persistRequested = true;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
        return await navigator.storage.persist();
      }
    } catch {
      // Ignore storage persistence errors on unsupported browsers
    }
    return false;
  }

  async isPersisted(): Promise<boolean> {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
        return await navigator.storage.persisted();
      }
    } catch {
      // Ignore
    }
    return false;
  }

  async getHealth(latexEngineReady: boolean = false): Promise<StorageHealth> {
    let indexedDbOk = false;
    try {
      await this.open();
      indexedDbOk = true;
    } catch {
      indexedDbOk = false;
    }

    const persisted = await this.isPersisted();
    let quotaBytes: number | null = null;
    let usageBytes: number | null = null;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        quotaBytes = est.quota ?? null;
        usageBytes = est.usage ?? null;
      }
    } catch {
      // Ignore estimate errors
    }

    return {
      indexedDbOk,
      persisted,
      quotaBytes,
      usageBytes,
      latexEngineReady,
      defaultModel: DEFAULT_APP_SETTINGS.geminiModel,
    };
  }

  // ---------------------------------------------------------------------------
  // Workspaces
  // ---------------------------------------------------------------------------

  async listWorkspaces(): Promise<WorkspaceWithDocs[]> {
    const db = await this.open();
    const [workspaces, docs] = await Promise.all([
      db.getAll('workspaces'),
      db.getAll('documents'),
    ]);

    const docsByWs = new Map<string, DocumentRecord[]>();
    for (const doc of docs) {
      const list = docsByWs.get(doc.workspaceId) ?? [];
      list.push(doc);
      docsByWs.set(doc.workspaceId, list);
    }

    return workspaces
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((ws) => ({
        ...ws,
        docs: (docsByWs.get(ws.id) ?? []).sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        ),
      }));
  }

  async getWorkspace(id: string): Promise<WorkspaceWithDocs | null> {
    const db = await this.open();
    const ws = await db.get('workspaces', id);
    if (!ws) return null;
    const docs = await db.getAllFromIndex('documents', 'by-workspace', id);
    docs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ...ws, docs };
  }

  async createWorkspace(name: string, id?: string): Promise<WorkspaceWithDocs> {
    await this.requestPersistentStorage();
    const db = await this.open();
    const now = new Date().toISOString();
    const trimmed = name.trim();
    if (!trimmed) throw new Error('Workspace name cannot be empty');

    const ws: Workspace = {
      id: id ?? generateId('ws'),
      name: trimmed,
      expanded: true,
      createdAt: now,
      updatedAt: now,
    };
    await db.put('workspaces', ws);
    return { ...ws, docs: [] };
  }

  async updateWorkspace(
    id: string,
    patch: { name?: string; expanded?: boolean },
  ): Promise<WorkspaceWithDocs | null> {
    const db = await this.open();
    const existing = await db.get('workspaces', id);
    if (!existing) return null;

    const updated: Workspace = {
      ...existing,
      name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
      expanded: patch.expanded !== undefined ? patch.expanded : existing.expanded,
      updatedAt: new Date().toISOString(),
    };
    await db.put('workspaces', updated);
    const docs = await db.getAllFromIndex('documents', 'by-workspace', id);
    docs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { ...updated, docs };
  }

  async deleteWorkspace(id: string): Promise<string[]> {
    const db = await this.open();
    const docs = await db.getAllFromIndex('documents', 'by-workspace', id);
    const docIds = docs.map((d) => d.id);

    const tx = db.transaction(
      ['workspaces', 'documents', 'pdf_blobs', 'notes', 'assets', 'chunks'],
      'readwrite',
    );

    await tx.objectStore('workspaces').delete(id);

    for (const docId of docIds) {
      await tx.objectStore('documents').delete(docId);
      await tx.objectStore('pdf_blobs').delete(docId);
      await tx.objectStore('notes').delete(docId);
    }

    const assetKeys = await tx.objectStore('assets').index('by-workspace').getAllKeys(id);
    for (const key of assetKeys) {
      await tx.objectStore('assets').delete(key);
    }

    const chunkKeys = await tx.objectStore('chunks').index('by-workspace').getAllKeys(id);
    for (const key of chunkKeys) {
      await tx.objectStore('chunks').delete(key);
    }

    await tx.done;
    return docIds;
  }

  // ---------------------------------------------------------------------------
  // Documents & PDF Blobs
  // ---------------------------------------------------------------------------

  async getDocument(docId: string): Promise<DocumentRecord | null> {
    const db = await this.open();
    return (await db.get('documents', docId)) ?? null;
  }

  async listAllDocuments(): Promise<DocumentRecord[]> {
    const db = await this.open();
    return db.getAll('documents');
  }

  async createDocument(params: {
    id?: string;
    workspaceId: string;
    name: string;
    docType: DocType;
    tag?: string;
    noteTitle?: string | null;
    pageCount?: number;
    sizeBytes?: number;
    pdfBlob?: Blob;
    initialNote?: string;
  }): Promise<DocumentRecord> {
    await this.requestPersistentStorage();
    const db = await this.open();
    const ws = await db.get('workspaces', params.workspaceId);
    if (!ws) throw new Error(`Workspace not found: ${params.workspaceId}`);

    const now = new Date().toISOString();
    const docId = params.id ?? generateId('doc');
    const cleanName = params.name.trim();
    if (!cleanName) throw new Error('Document name cannot be empty');

    const record: DocumentRecord = {
      id: docId,
      workspaceId: params.workspaceId,
      name: cleanName,
      docType: params.docType,
      tag: params.tag ?? (params.docType === 'latex' ? 'LaTeX' : 'Uploaded'),
      noteTitle:
        params.noteTitle !== undefined
          ? params.noteTitle
          : cleanName.replace(/\.(pdf|tex)$/i, '').slice(0, 255),
      pageCount: params.pageCount ?? 0,
      sizeBytes: params.sizeBytes ?? params.pdfBlob?.size ?? 0,
      chunksIndexed: params.docType === 'latex',
      createdAt: now,
      updatedAt: now,
    };

    const tx = db.transaction(['documents', 'pdf_blobs', 'notes'], 'readwrite');
    await tx.objectStore('documents').put(record);
    if (params.pdfBlob) {
      await tx.objectStore('pdf_blobs').put({
        docId,
        blob: params.pdfBlob,
        mimeType: params.pdfBlob.type || 'application/pdf',
        updatedAt: now,
      });
    }
    if (params.initialNote !== undefined) {
      await tx.objectStore('notes').put({
        docId,
        content: params.initialNote,
        updatedAt: now,
      });
    }
    await tx.done;

    return record;
  }

  async updateDocument(
    docId: string,
    patch: Partial<
      Pick<DocumentRecord, 'name' | 'tag' | 'noteTitle' | 'pageCount' | 'sizeBytes' | 'chunksIndexed'>
    >,
  ): Promise<DocumentRecord | null> {
    const db = await this.open();
    const existing = await db.get('documents', docId);
    if (!existing) return null;

    const updated: DocumentRecord = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await db.put('documents', updated);
    return updated;
  }

  async deleteDocument(docId: string): Promise<boolean> {
    const db = await this.open();
    const existing = await db.get('documents', docId);
    if (!existing) return false;

    const tx = db.transaction(['documents', 'pdf_blobs', 'notes', 'chunks'], 'readwrite');
    await tx.objectStore('documents').delete(docId);
    await tx.objectStore('pdf_blobs').delete(docId);
    await tx.objectStore('notes').delete(docId);
    const chunkKeys = await tx.objectStore('chunks').index('by-doc').getAllKeys(docId);
    for (const key of chunkKeys) {
      await tx.objectStore('chunks').delete(key);
    }
    await tx.done;
    return true;
  }

  async getPdfBlob(docId: string): Promise<Blob | null> {
    const db = await this.open();
    const row = await db.get('pdf_blobs', docId);
    return row?.blob ?? null;
  }

  async savePdfBlob(docId: string, blob: Blob): Promise<void> {
    const db = await this.open();
    await db.put('pdf_blobs', {
      docId,
      blob,
      mimeType: blob.type || 'application/pdf',
      updatedAt: new Date().toISOString(),
    });
  }

  // ---------------------------------------------------------------------------
  // Notes (Markdown notes or LaTeX source)
  // ---------------------------------------------------------------------------

  async getNote(docId: string): Promise<NoteRecord | null> {
    const db = await this.open();
    return (await db.get('notes', docId)) ?? null;
  }

  async listAllNotes(): Promise<NoteRecord[]> {
    const db = await this.open();
    return db.getAll('notes');
  }

  async saveNote(docId: string, content: string): Promise<NoteRecord> {
    const db = await this.open();
    const record: NoteRecord = {
      docId,
      content,
      updatedAt: new Date().toISOString(),
    };
    await db.put('notes', record);
    return record;
  }

  // ---------------------------------------------------------------------------
  // Workspace Assets (figures, references.bib, .sty/.cls)
  // ---------------------------------------------------------------------------

  async listWorkspaceAssets(workspaceId: string): Promise<AssetRecord[]> {
    const db = await this.open();
    const rows = await db.getAllFromIndex('assets', 'by-workspace', workspaceId);
    return rows.sort((a, b) => a.path.localeCompare(b.path));
  }

  async getWorkspaceAsset(workspaceId: string, rawPath: string): Promise<AssetRecord | null> {
    const db = await this.open();
    const path = normalizeAssetPath(rawPath);
    return (await db.get('assets', `${workspaceId}/${path}`)) ?? null;
  }

  async saveWorkspaceAsset(
    workspaceId: string,
    rawPath: string,
    data: Uint8Array,
    mimeType: string = 'application/octet-stream',
  ): Promise<AssetRecord> {
    const db = await this.open();
    const path = normalizeAssetPath(rawPath);
    const record: AssetRecord = {
      key: `${workspaceId}/${path}`,
      workspaceId,
      path,
      mimeType,
      sizeBytes: data.byteLength,
      data,
      updatedAt: new Date().toISOString(),
    };
    await db.put('assets', record);
    return record;
  }

  async deleteWorkspaceAsset(workspaceId: string, rawPath: string): Promise<boolean> {
    const db = await this.open();
    const path = normalizeAssetPath(rawPath);
    const key = `${workspaceId}/${path}`;
    const existing = await db.get('assets', key);
    if (!existing) return false;
    await db.delete('assets', key);
    return true;
  }

  // ---------------------------------------------------------------------------
  // Document Chunks (extracted PDF text for search & RAG)
  // ---------------------------------------------------------------------------

  async replaceDocumentChunks(
    docId: string,
    workspaceId: string,
    chunks: Array<{ page: number; section: string | null; text: string }>,
  ): Promise<DocumentChunk[]> {
    const db = await this.open();
    const tx = db.transaction(['chunks', 'documents'], 'readwrite');
    const chunkStore = tx.objectStore('chunks');

    const oldKeys = await chunkStore.index('by-doc').getAllKeys(docId);
    for (const key of oldKeys) {
      await chunkStore.delete(key);
    }

    const stored: DocumentChunk[] = chunks.map((c, idx) => ({
      id: `${docId}::${idx}`,
      docId,
      workspaceId,
      chunkIndex: idx,
      page: c.page,
      section: c.section,
      text: c.text,
    }));

    for (const row of stored) {
      await chunkStore.put(row);
    }

    const doc = await tx.objectStore('documents').get(docId);
    if (doc) {
      await tx.objectStore('documents').put({
        ...doc,
        chunksIndexed: true,
        updatedAt: new Date().toISOString(),
      });
    }

    await tx.done;
    return stored;
  }

  async getDocumentChunks(docId: string): Promise<DocumentChunk[]> {
    const db = await this.open();
    const rows = await db.getAllFromIndex('chunks', 'by-doc', docId);
    return rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
  }

  async listAllChunks(): Promise<DocumentChunk[]> {
    const db = await this.open();
    return db.getAll('chunks');
  }

  // ---------------------------------------------------------------------------
  // Chats & Messages
  // ---------------------------------------------------------------------------

  async listChats(): Promise<ChatSession[]> {
    const db = await this.open();
    const rows = await db.getAll('chats');
    return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async createChat(params: {
    title?: string;
    originDocId?: string | null;
  } = {}): Promise<ChatSession> {
    const db = await this.open();
    const now = new Date().toISOString();
    let originTitle: string | null = null;
    if (params.originDocId) {
      const doc = await db.get('documents', params.originDocId);
      if (doc) originTitle = doc.noteTitle || doc.name;
    }

    const session: ChatSession = {
      id: generateId('chat'),
      title: params.title?.trim() || 'New Chat',
      originDocId: params.originDocId ?? null,
      originTitle,
      createdAt: now,
      updatedAt: now,
    };
    await db.put('chats', session);
    return session;
  }

  async renameChat(chatId: string, title: string): Promise<ChatSession | null> {
    const db = await this.open();
    const existing = await db.get('chats', chatId);
    if (!existing) return null;
    const updated: ChatSession = {
      ...existing,
      title: title.trim() || existing.title,
      updatedAt: new Date().toISOString(),
    };
    await db.put('chats', updated);
    return updated;
  }

  async deleteChat(chatId: string): Promise<boolean> {
    const db = await this.open();
    const existing = await db.get('chats', chatId);
    if (!existing) return false;

    const tx = db.transaction(['chats', 'messages'], 'readwrite');
    await tx.objectStore('chats').delete(chatId);
    const msgKeys = await tx.objectStore('messages').index('by-chat').getAllKeys(chatId);
    for (const key of msgKeys) {
      await tx.objectStore('messages').delete(key);
    }
    await tx.done;
    return true;
  }

  async getChatMessages(chatId: string, limit: number = 200): Promise<ChatMessage[]> {
    const db = await this.open();
    const rows = await db.getAllFromIndex('messages', 'by-chat', chatId);
    rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return limit > 0 && rows.length > limit ? rows.slice(-limit) : rows;
  }

  async addChatMessage(params: {
    chatId: string;
    role: 'user' | 'assistant';
    content: string;
    citedPages?: number[];
    codePatch?: string | null;
    actionType?: string | null;
  }): Promise<ChatMessage> {
    const db = await this.open();
    const now = new Date().toISOString();
    const msg: ChatMessage = {
      id: generateId('msg'),
      chatId: params.chatId,
      role: params.role,
      content: params.content,
      citedPages: params.citedPages ?? [],
      codePatch: params.codePatch ?? null,
      actionType: params.actionType ?? null,
      createdAt: now,
    };

    const tx = db.transaction(['messages', 'chats'], 'readwrite');
    await tx.objectStore('messages').put(msg);
    const chat = await tx.objectStore('chats').get(params.chatId);
    if (chat) {
      await tx.objectStore('chats').put({ ...chat, updatedAt: now });
    }
    await tx.done;
    return msg;
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------

  async getSettings(): Promise<AppSettings> {
    const db = await this.open();
    const row = await db.get('settings', 'app');
    return { ...DEFAULT_APP_SETTINGS, ...(row?.value ?? {}) };
  }

  async saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const db = await this.open();
    const current = await this.getSettings();
    const merged: AppSettings = { ...current, ...patch };
    await db.put('settings', { key: 'app', value: merged });
    return merged;
  }

  // ---------------------------------------------------------------------------
  // Bulk clear (used by backup restore)
  // ---------------------------------------------------------------------------

  async clearAll(): Promise<void> {
    const db = await this.open();
    const storeNames = [
      'workspaces',
      'documents',
      'pdf_blobs',
      'notes',
      'assets',
      'chunks',
      'chats',
      'messages',
      'settings',
    ] as const;
    const tx = db.transaction([...storeNames], 'readwrite');
    for (const name of storeNames) {
      await tx.objectStore(name).clear();
    }
    await tx.done;
  }
}
