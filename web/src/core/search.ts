import MiniSearch from 'minisearch';
import type { DocumentChunk, DocumentRecord, NoteRecord, SearchHit } from './types';

interface IndexedRecord {
  id: string; kind: 'chunk' | 'note' | 'document'; docId: string; workspaceId: string;
  title: string; text: string; page?: number; section?: string | null;
}

function makeSnippet(text: string, query: string, maxLen = 180): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const lower = clean.toLowerCase();
  const idx = query.toLowerCase().split(/\s+/).filter((t) => t.length > 1)
    .map((t) => lower.indexOf(t)).find((p) => p !== -1) ?? -1;
  if (idx === -1) return `${clean.slice(0, maxLen)}…`;
  const start = Math.max(0, idx - 50);
  const end = Math.min(clean.length, start + maxLen);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

export class ClientSearchIndex {
  private readonly engine = new MiniSearch<IndexedRecord>({
    fields: ['title', 'text', 'section'],
    storeFields: ['kind', 'docId', 'workspaceId', 'title', 'text', 'page', 'section'],
    searchOptions: { boost: { title: 2.5, section: 1.5, text: 1 }, prefix: true, fuzzy: 0.15 },
  });
  private readonly records = new Map<string, IndexedRecord>();
  private readonly idsByDoc = new Map<string, Set<string>>();

  clear(): void {
    this.engine.removeAll();
    this.records.clear();
    this.idsByDoc.clear();
  }

  private upsert(rec: IndexedRecord): void {
    if (this.records.has(rec.id)) this.engine.discard(rec.id);
    this.engine.add(rec);
    this.records.set(rec.id, rec);
    (this.idsByDoc.get(rec.docId) ?? this.idsByDoc.set(rec.docId, new Set()).get(rec.docId)!).add(rec.id);
  }

  private remove(id: string): void {
    const rec = this.records.get(id);
    if (!rec) return;
    this.engine.discard(id);
    this.records.delete(id);
    this.idsByDoc.get(rec.docId)?.delete(id);
  }

  indexDocument(doc: DocumentRecord): void {
    this.upsert({
      id: `doc::${doc.id}`, kind: 'document', docId: doc.id, workspaceId: doc.workspaceId,
      title: doc.noteTitle || doc.name, text: `${doc.name} ${doc.tag}`,
    });
  }

  indexNote(doc: DocumentRecord, note: NoteRecord): void {
    this.upsert({
      id: `note::${doc.id}`, kind: 'note', docId: doc.id, workspaceId: doc.workspaceId,
      title: doc.noteTitle || doc.name, text: note.content,
    });
  }

  indexChunks(doc: DocumentRecord, chunks: DocumentChunk[]): void {
    for (const id of Array.from(this.idsByDoc.get(doc.id) ?? [])) {
      if (id.startsWith('chunk::')) this.remove(id);
    }
    const title = doc.noteTitle || doc.name;
    for (const c of chunks) {
      this.upsert({
        id: `chunk::${c.id}`, kind: 'chunk', docId: c.docId, workspaceId: c.workspaceId,
        title, text: c.text, page: c.page, section: c.section,
      });
    }
  }

  removeDocument(docId: string): void {
    for (const id of Array.from(this.idsByDoc.get(docId) ?? [])) this.remove(id);
    this.idsByDoc.delete(docId);
  }

  hydrateAll(docs: DocumentRecord[], notes: NoteRecord[], chunks: DocumentChunk[]): void {
    this.clear();
    const docMap = new Map(docs.map((d) => [d.id, d]));
    for (const d of docs) this.indexDocument(d);
    for (const n of notes) { const d = docMap.get(n.docId); if (d) this.indexNote(d, n); }
    const byDoc = new Map<string, DocumentChunk[]>();
    for (const c of chunks) (byDoc.get(c.docId) ?? byDoc.set(c.docId, []).get(c.docId)!).push(c);
    for (const [docId, list] of byDoc) { const d = docMap.get(docId); if (d) this.indexChunks(d, list); }
  }

  search(
    query: string,
    options?: { docIds?: string[]; workspaceId?: string; kinds?: Array<'chunk' | 'note' | 'document'>; limit?: number },
  ): SearchHit[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const docIds = options?.docIds ? new Set(options.docIds) : null;
    const kinds = options?.kinds ? new Set(options.kinds) : null;
    const filter = (res: { id: string }) => {
      const r = this.records.get(res.id);
      return Boolean(
        r &&
        (!docIds || docIds.has(r.docId)) &&
        (!options?.workspaceId || r.workspaceId === options.workspaceId) &&
        (!kinds || kinds.has(r.kind)),
      );
    };

    const hits = this.engine.search(trimmed, { combineWith: 'AND', filter });
    const final = hits.length ? hits : this.engine.search(trimmed, { combineWith: 'OR', filter });
    return final.slice(0, options?.limit ?? 20).map((res) => {
      const r = this.records.get(res.id)!;
      return {
        kind: r.kind, docId: r.docId, workspaceId: r.workspaceId, title: r.title,
        snippet: makeSnippet(r.text, trimmed), page: r.page, section: r.section, score: res.score,
      };
    });
  }
}
