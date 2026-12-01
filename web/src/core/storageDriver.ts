import {
  generateValidatedLatex,
  streamGroundedAnswer,
  testGeminiApiKey,
  type GroundedContextBlock,
  type StreamCallbacks,
} from './ai';
import { exportBackupZip, importBackupZip, type RestoreSummary } from './backup';
import { RsrchDatabase } from './db';
import { ClientSearchIndex } from './search';
import { ensureWasmTexEngine } from './wasmtexEngine';
import type {
  AppSettings,
  AssetRecord,
  BuildResult,
  ChatMessage,
  ChatSession,
  DocumentRecord,
  NoteRecord,
  SearchHit,
  StorageHealth,
  WorkspaceWithDocs,
} from './types';
import {
  compileLatexInMemory,
  isWasmLatexEngineReady,
} from './workers/latex.worker';
import { extractAndChunkPdf } from './workers/pdf.worker';

export class ClientStorageDriver {
  readonly db: RsrchDatabase;
  readonly search: ClientSearchIndex;
  private hydrated = false;

  constructor(dbName?: string) {
    this.db = new RsrchDatabase(dbName);
    this.search = new ClientSearchIndex();
  }

  async init(): Promise<void> {
    if (this.hydrated) return;
    await this.db.open();
    const [docs, notes, chunks] = await Promise.all([
      this.db.listAllDocuments(),
      this.db.listAllNotes(),
      this.db.listAllChunks(),
    ]);
    this.search.hydrateAll(docs, notes, chunks);
    this.hydrated = true;
  }

  async getHealth(): Promise<StorageHealth> {
    return this.db.getHealth(isWasmLatexEngineReady());
  }

  // --- Workspaces ---

  listWorkspaces(): Promise<WorkspaceWithDocs[]> {
    return this.db.listWorkspaces();
  }

  createWorkspace(name: string): Promise<WorkspaceWithDocs> {
    return this.db.createWorkspace(name);
  }

  updateWorkspace(
    id: string,
    patch: { name?: string; expanded?: boolean },
  ): Promise<WorkspaceWithDocs | null> {
    return this.db.updateWorkspace(id, patch);
  }

  async deleteWorkspace(id: string): Promise<string[]> {
    const deletedDocIds = await this.db.deleteWorkspace(id);
    for (const docId of deletedDocIds) {
      this.search.removeDocument(docId);
    }
    return deletedDocIds;
  }

  // --- Documents & PDFs ---

  async uploadPdf(workspaceId: string, file: File): Promise<DocumentRecord> {
    const buffer = await file.arrayBuffer();
    const blob = new Blob([buffer], { type: file.type || 'application/pdf' });

    let pageCount = 0;
    let rawChunks: Array<{ page: number; section: string | null; text: string }> = [];
    try {
      const extracted = await extractAndChunkPdf(buffer.slice(0));
      pageCount = extracted.pageCount;
      rawChunks = extracted.chunks;
    } catch {
      // Store document even if PDF text extraction fails (e.g. scanned/encrypted PDF)
    }

    const doc = await this.db.createDocument({
      workspaceId,
      name: file.name,
      docType: 'pdf',
      pageCount,
      sizeBytes: blob.size,
      pdfBlob: blob,
    });

    const storedChunks = await this.db.replaceDocumentChunks(doc.id, workspaceId, rawChunks);
    this.search.indexDocument(doc);
    this.search.indexChunks(doc, storedChunks);
    return { ...doc, chunksIndexed: true };
  }

  async createLatexDocument(
    workspaceId: string,
    name: string,
    initialSource: string = '',
  ): Promise<DocumentRecord> {
    const cleanName = name.trim().endsWith('.tex') ? name.trim() : `${name.trim()}.tex`;
    const doc = await this.db.createDocument({
      workspaceId,
      name: cleanName,
      docType: 'latex',
      initialNote: initialSource,
    });
    this.search.indexDocument(doc);
    if (initialSource) {
      this.search.indexNote(doc, {
        docId: doc.id,
        content: initialSource,
        updatedAt: doc.updatedAt,
      });
    }
    return doc;
  }

  async deleteDocument(docId: string): Promise<boolean> {
    const ok = await this.db.deleteDocument(docId);
    if (ok) this.search.removeDocument(docId);
    return ok;
  }

  getPdfBlob(docId: string): Promise<Blob | null> {
    return this.db.getPdfBlob(docId);
  }

  // --- Notes ---

  getNote(docId: string): Promise<NoteRecord | null> {
    return this.db.getNote(docId);
  }

  async saveNote(docId: string, content: string): Promise<NoteRecord> {
    const note = await this.db.saveNote(docId, content);
    const doc = await this.db.getDocument(docId);
    if (doc) this.search.indexNote(doc, note);
    return note;
  }

  // --- Assets & BibTeX ---

  listWorkspaceAssets(workspaceId: string): Promise<AssetRecord[]> {
    return this.db.listWorkspaceAssets(workspaceId);
  }

  saveWorkspaceAsset(
    workspaceId: string,
    path: string,
    data: Uint8Array,
    mimeType?: string,
  ): Promise<AssetRecord> {
    return this.db.saveWorkspaceAsset(workspaceId, path, data, mimeType);
  }

  deleteWorkspaceAsset(workspaceId: string, path: string): Promise<boolean> {
    return this.db.deleteWorkspaceAsset(workspaceId, path);
  }

  async getBibtex(workspaceId: string): Promise<string> {
    const asset = await this.db.getWorkspaceAsset(workspaceId, 'references.bib');
    if (!asset) return '';
    return new TextDecoder().decode(asset.data);
  }

  async saveBibtex(workspaceId: string, content: string): Promise<void> {
    await this.db.saveWorkspaceAsset(
      workspaceId,
      'references.bib',
      new TextEncoder().encode(content),
      'application/x-bibtex',
    );
  }

  // --- Search ---

  async searchAll(
    query: string,
    options?: { workspaceId?: string; docIds?: string[]; limit?: number },
  ): Promise<SearchHit[]> {
    await this.init();
    return this.search.search(query, options);
  }

  // --- LaTeX Compilation ---

  async compileLatex(docId: string): Promise<BuildResult> {
    const doc = await this.db.getDocument(docId);
    if (!doc) throw new Error(`Document not found: ${docId}`);

    const [note, assets, settings] = await Promise.all([
      this.db.getNote(docId),
      this.db.listWorkspaceAssets(doc.workspaceId),
      this.db.getSettings(),
    ]);

    ensureWasmTexEngine(settings);

    const result = await compileLatexInMemory({
      docId,
      entrypoint: `${docId}.tex`,
      source: note?.content ?? '',
      assets: assets.map((a) => ({ path: a.path, data: a.data })),
    });

    if (result.status === 'success' && result.pdfBytes) {
      const copy = new Uint8Array(result.pdfBytes.byteLength);
      copy.set(result.pdfBytes);
      await this.db.savePdfBlob(
        docId,
        new Blob([copy.buffer], { type: 'application/pdf' }),
      );
    }

    return result;
  }

  // --- AI Chat ---

  listChats(): Promise<ChatSession[]> {
    return this.db.listChats();
  }

  createChat(params?: { title?: string; originDocId?: string | null }): Promise<ChatSession> {
    return this.db.createChat(params);
  }

  getChatMessages(chatId: string): Promise<ChatMessage[]> {
    return this.db.getChatMessages(chatId);
  }

  deleteChat(chatId: string): Promise<boolean> {
    return this.db.deleteChat(chatId);
  }

  async sendChatMessage(params: {
    chatId: string;
    message: string;
    contextDocIds?: string[];
    callbacks?: StreamCallbacks;
  }): Promise<ChatMessage> {
    await this.init();
    const settings = await this.db.getSettings();
    const priorHistory = await this.db.getChatMessages(params.chatId, 20);
    await this.db.addChatMessage({
      chatId: params.chatId,
      role: 'user',
      content: params.message,
    });

    const contextBlocks = await this.buildContextBlocks(params.message, params.contextDocIds ?? []);
    const trimmed = params.message.trim();

    if (trimmed.startsWith('/latex ') || trimmed.startsWith('/fix ')) {
      const isFix = trimmed.startsWith('/fix ');
      const instruction = trimmed.slice(isFix ? 5 : 7).trim();
      if (!instruction) {
        return this.db.addChatMessage({
          chatId: params.chatId,
          role: 'assistant',
          content: `Please provide an instruction after ${isFix ? '/fix' : '/latex'}.`,
        });
      }

      const activeDocId = params.contextDocIds?.[0];
      const currentNote = activeDocId ? await this.db.getNote(activeDocId) : null;
      const gen = await generateValidatedLatex({
        settings,
        mode: isFix ? 'fix' : 'latex',
        instruction,
        currentLatex: currentNote?.content ?? '',
        compilerError: isFix ? instruction : undefined,
        contextBlocks,
        signal: params.callbacks?.signal,
      });

      const content = gen.warning
        ? `\`\`\`latex\n${gen.code}\n\`\`\`\n\n> ⚠️ ${gen.warning}`
        : `\`\`\`latex\n${gen.code}\n\`\`\``;

      return this.db.addChatMessage({
        chatId: params.chatId,
        role: 'assistant',
        content,
        codePatch: gen.code,
        actionType: isFix ? 'fix' : 'latex',
      });
    }

    const answer = await streamGroundedAnswer({
      settings,
      question: params.message,
      history: priorHistory,
      contextBlocks,
      callbacks: params.callbacks,
    });

    return this.db.addChatMessage({
      chatId: params.chatId,
      role: 'assistant',
      content: answer.content,
      citedPages: answer.citedPages,
    });
  }

  private async buildContextBlocks(
    query: string,
    docIds: string[],
  ): Promise<GroundedContextBlock[]> {
    if (docIds.length === 0) return [];
    const blocks: GroundedContextBlock[] = [];

    const pdfDocIds: string[] = [];
    for (const docId of docIds) {
      const doc = await this.db.getDocument(docId);
      if (!doc) continue;
      if (doc.docType === 'latex') {
        const note = await this.db.getNote(docId);
        if (note?.content.trim()) {
          blocks.push({ docTitle: doc.noteTitle || doc.name, text: note.content });
        }
      } else {
        pdfDocIds.push(docId);
      }
    }

    if (pdfDocIds.length > 0) {
      const hits = this.search.search(query, {
        docIds: pdfDocIds,
        kinds: ['chunk'],
        limit: 12,
      });
      for (const hit of hits) {
        blocks.push({
          docTitle: hit.title,
          page: hit.page,
          section: hit.section,
          text: hit.snippet,
        });
      }
    }

    return blocks;
  }

  // --- Settings & Backup ---

  getSettings(): Promise<AppSettings> {
    return this.db.getSettings();
  }

  saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    return this.db.saveSettings(patch);
  }

  testApiKey(apiKey: string, model?: string): Promise<{ valid: boolean; error?: string }> {
    return testGeminiApiKey(apiKey, model);
  }

  exportBackup(): Promise<Uint8Array> {
    return exportBackupZip(this.db);
  }

  async importBackup(zipBytes: Uint8Array): Promise<RestoreSummary> {
    const summary = await importBackupZip(this.db, zipBytes);
    this.hydrated = false;
    await this.init();
    return summary;
  }
}
