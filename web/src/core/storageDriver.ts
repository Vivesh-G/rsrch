import {
  generateValidatedLatex, streamGroundedAnswer, testGeminiApiKey,
  type GroundedContextBlock, type StreamCallbacks,
} from './ai';
import { exportBackupZip, importBackupZip, type RestoreSummary } from './backup';
import { RsrchDatabase } from './db';
import { ClientSearchIndex } from './search';
import type {
  AppSettings, AssetRecord, BuildResult, ChatMessage, ChatSession,
  DocumentRecord, NoteRecord, SearchHit, StorageHealth, WorkspaceWithDocs,
} from './types';
import { ensureWasmTexEngine } from './wasmtexEngine';
import { compileLatexInMemory, isWasmLatexEngineReady } from './workers/latex.worker';
import { extractAndChunkPdf } from './workers/pdf.worker';

export class ClientStorageDriver {
  readonly db: RsrchDatabase;
  readonly search = new ClientSearchIndex();
  private hydrated = false;

  constructor(dbName?: string) {
    this.db = new RsrchDatabase(dbName);
  }

  async init(): Promise<void> {
    if (this.hydrated) return;
    await this.db.open();
    const [docs, notes, chunks] = await Promise.all([
      this.db.listAllDocuments(), this.db.listAllNotes(), this.db.listAllChunks(),
    ]);
    this.search.hydrateAll(docs, notes, chunks);
    this.hydrated = true;
  }

  getHealth = (): Promise<StorageHealth> => this.db.getHealth(isWasmLatexEngineReady());
  listWorkspaces = (): Promise<WorkspaceWithDocs[]> => this.db.listWorkspaces();
  createWorkspace = (name: string): Promise<WorkspaceWithDocs> => this.db.createWorkspace(name);
  updateWorkspace = (id: string, patch: { name?: string; expanded?: boolean }) =>
    this.db.updateWorkspace(id, patch);

  async deleteWorkspace(id: string): Promise<string[]> {
    const deleted = await this.db.deleteWorkspace(id);
    deleted.forEach((docId) => this.search.removeDocument(docId));
    return deleted;
  }

  async uploadPdf(workspaceId: string, file: File): Promise<DocumentRecord> {
    const buffer = await file.arrayBuffer();
    const blob = new Blob([buffer], { type: file.type || 'application/pdf' });
    let pageCount = 0;
    let rawChunks: Array<{ page: number; section: string | null; text: string }> = [];
    try {
      const extracted = await extractAndChunkPdf(buffer.slice(0));
      pageCount = extracted.pageCount;
      rawChunks = extracted.chunks;
    } catch { /* store even if text extraction fails */ }

    const doc = await this.db.createDocument({
      workspaceId, name: file.name, docType: 'pdf', pageCount, sizeBytes: blob.size, pdfBlob: blob,
    });
    const stored = await this.db.replaceDocumentChunks(doc.id, workspaceId, rawChunks);
    this.search.indexDocument(doc);
    this.search.indexChunks(doc, stored);
    return { ...doc, chunksIndexed: true };
  }

  async createLatexDocument(workspaceId: string, name: string, initialSource = ''): Promise<DocumentRecord> {
    const trimmed = name.trim();
    const doc = await this.db.createDocument({
      workspaceId, name: trimmed.endsWith('.tex') ? trimmed : `${trimmed}.tex`,
      docType: 'latex', initialNote: initialSource,
    });
    this.search.indexDocument(doc);
    if (initialSource) this.search.indexNote(doc, { docId: doc.id, content: initialSource, updatedAt: doc.updatedAt });
    return doc;
  }

  async deleteDocument(docId: string): Promise<boolean> {
    const ok = await this.db.deleteDocument(docId);
    if (ok) this.search.removeDocument(docId);
    return ok;
  }

  getPdfBlob = (docId: string): Promise<Blob | null> => this.db.getPdfBlob(docId);
  getNote = (docId: string): Promise<NoteRecord | null> => this.db.getNote(docId);

  async saveNote(docId: string, content: string): Promise<NoteRecord> {
    const note = await this.db.saveNote(docId, content);
    const doc = await this.db.getDocument(docId);
    if (doc) this.search.indexNote(doc, note);
    return note;
  }

  listWorkspaceAssets = (wsId: string): Promise<AssetRecord[]> => this.db.listWorkspaceAssets(wsId);
  saveWorkspaceAsset = (wsId: string, path: string, data: Uint8Array, mimeType?: string) =>
    this.db.saveWorkspaceAsset(wsId, path, data, mimeType);
  deleteWorkspaceAsset = (wsId: string, path: string) => this.db.deleteWorkspaceAsset(wsId, path);

  async getBibtex(workspaceId: string): Promise<string> {
    const asset = await this.db.getWorkspaceAsset(workspaceId, 'references.bib');
    return asset ? new TextDecoder().decode(asset.data) : '';
  }

  async saveBibtex(workspaceId: string, content: string): Promise<void> {
    await this.db.saveWorkspaceAsset(
      workspaceId, 'references.bib', new TextEncoder().encode(content), 'application/x-bibtex',
    );
  }

  async searchAll(query: string, options?: { workspaceId?: string; docIds?: string[]; limit?: number }): Promise<SearchHit[]> {
    await this.init();
    return this.search.search(query, options);
  }

  async compileLatex(docId: string): Promise<BuildResult> {
    const doc = await this.db.getDocument(docId);
    if (!doc) throw new Error(`Document not found: ${docId}`);
    const [note, assets, settings] = await Promise.all([
      this.db.getNote(docId), this.db.listWorkspaceAssets(doc.workspaceId), this.db.getSettings(),
    ]);
    ensureWasmTexEngine(settings);

    const result = await compileLatexInMemory({
      docId, entrypoint: `${docId}.tex`, source: note?.content ?? '',
      assets: assets.map((a) => ({ path: a.path, data: a.data })),
    });
    if (result.status === 'success' && result.pdfBytes) {
      const copy = new Uint8Array(result.pdfBytes);
      await this.db.savePdfBlob(docId, new Blob([copy.buffer], { type: 'application/pdf' }));
    }
    return result;
  }

  listChats = (): Promise<ChatSession[]> => this.db.listChats();
  createChat = (params?: { title?: string; originDocId?: string | null }) => this.db.createChat(params);
  getChatMessages = (chatId: string): Promise<ChatMessage[]> => this.db.getChatMessages(chatId);
  deleteChat = (chatId: string): Promise<boolean> => this.db.deleteChat(chatId);

  async sendChatMessage(params: {
    chatId: string; message: string; contextDocIds?: string[]; callbacks?: StreamCallbacks;
  }): Promise<ChatMessage> {
    await this.init();
    const [settings, priorHistory] = await Promise.all([
      this.db.getSettings(), this.db.getChatMessages(params.chatId, 20),
    ]);
    await this.db.addChatMessage({ chatId: params.chatId, role: 'user', content: params.message });

    const contextBlocks = await this.buildContextBlocks(params.message, params.contextDocIds ?? []);
    const trimmed = params.message.trim();

    if (trimmed.startsWith('/latex ') || trimmed.startsWith('/fix ')) {
      const isFix = trimmed.startsWith('/fix ');
      const instruction = trimmed.slice(isFix ? 5 : 7).trim();
      if (!instruction) {
        return this.db.addChatMessage({
          chatId: params.chatId, role: 'assistant',
          content: `Please provide an instruction after ${isFix ? '/fix' : '/latex'}.`,
        });
      }
      const activeDocId = params.contextDocIds?.[0];
      const currentNote = activeDocId ? await this.db.getNote(activeDocId) : null;
      const gen = await generateValidatedLatex({
        settings, mode: isFix ? 'fix' : 'latex', instruction,
        currentLatex: currentNote?.content ?? '', compilerError: isFix ? instruction : undefined,
        contextBlocks, signal: params.callbacks?.signal,
      });
      const content = `\`\`\`latex\n${gen.code}\n\`\`\`${gen.warning ? `\n\n> ⚠️ ${gen.warning}` : ''}`;
      return this.db.addChatMessage({
        chatId: params.chatId, role: 'assistant', content,
        codePatch: gen.code, actionType: isFix ? 'fix' : 'latex',
      });
    }

    const answer = await streamGroundedAnswer({
      settings, question: params.message, history: priorHistory, contextBlocks, callbacks: params.callbacks,
    });
    return this.db.addChatMessage({
      chatId: params.chatId, role: 'assistant', content: answer.content, citedPages: answer.citedPages,
    });
  }

  private async buildContextBlocks(query: string, docIds: string[]): Promise<GroundedContextBlock[]> {
    if (!docIds.length) return [];
    const blocks: GroundedContextBlock[] = [];
    const pdfDocIds: string[] = [];
    for (const docId of docIds) {
      const doc = await this.db.getDocument(docId);
      if (!doc) continue;
      if (doc.docType === 'latex') {
        const note = await this.db.getNote(docId);
        if (note?.content.trim()) blocks.push({ docTitle: doc.noteTitle || doc.name, text: note.content });
      } else pdfDocIds.push(docId);
    }
    if (pdfDocIds.length) {
      for (const hit of this.search.search(query, { docIds: pdfDocIds, kinds: ['chunk'], limit: 12 })) {
        blocks.push({ docTitle: hit.title, page: hit.page, section: hit.section, text: hit.snippet });
      }
    }
    return blocks;
  }

  getSettings = (): Promise<AppSettings> => this.db.getSettings();
  saveSettings = (patch: Partial<AppSettings>): Promise<AppSettings> => this.db.saveSettings(patch);
  testApiKey = (apiKey: string, model?: string) => testGeminiApiKey(apiKey, model);
  exportBackup = (): Promise<Uint8Array> => exportBackupZip(this.db);

  async importBackup(zipBytes: Uint8Array): Promise<RestoreSummary> {
    const summary = await importBackupZip(this.db, zipBytes);
    this.hydrated = false;
    await this.init();
    return summary;
  }
}
