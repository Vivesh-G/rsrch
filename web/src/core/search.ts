import MiniSearch from 'minisearch';
import type { DocumentChunk, DocumentRecord, NoteRecord, SearchHit } from './types';

interface IndexedRecord {
  id: string;
  kind: 'chunk' | 'note' | 'document';
  docId: string;
  workspaceId: string;
  title: string;
  text: string;
  page?: number;
  section?: string | null;
}

function makeSnippet(text: string, query: string, maxLen: number = 180): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);
  const lower = clean.toLowerCase();
  let idx = -1;
  for (const term of terms) {
    const pos = lower.indexOf(term);
    if (pos !== -1) {
      idx = pos;
      break;
    }
  }
  if (idx === -1) return `${clean.slice(0, maxLen)}…`;
  const start = Math.max(0, idx - 50);
  const end = Math.min(clean.length, start + maxLen);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

/**
 * Client-side BM25 full-text search index (MiniSearch) replacing SQLite FTS5.
 * Indexes document titles, notes/LaTeX sources, and extracted PDF chunks.
 */
export class ClientSearchIndex {
  private readonly engine: MiniSearch<IndexedRecord>;
  private readonly recordsById = new Map<string, IndexedRecord>();
  private readonly idsByDoc = new Map<string, Set<string>>();

  constructor() {
    this.engine = new MiniSearch<IndexedRecord>({
      fields: ['title', 'text', 'section'],
      storeFields: ['kind', 'docId', 'workspaceId', 'title', 'text', 'page', 'section'],
      searchOptions: {
        boost: { title: 2.5, section: 1.5, text: 1 },
        prefix: true,
        fuzzy: 0.15,
      },
    });
  }

  clear(): void {
    this.engine.removeAll();
    this.recordsById.clear();
    this.idsByDoc.clear();
  }

  private upsertRecord(rec: IndexedRecord): void {
    if (this.recordsById.has(rec.id)) {
      this.engine.discard(rec.id);
    }
    this.engine.add(rec);
    this.recordsById.set(rec.id, rec);
    let set = this.idsByDoc.get(rec.docId);
    if (!set) {
      set = new Set<string>();
      this.idsByDoc.set(rec.docId, set);
    }
    set.add(rec.id);
  }

  private removeRecord(id: string): void {
    const existing = this.recordsById.get(id);
    if (!existing) return;
    this.engine.discard(id);
    this.recordsById.delete(id);
    this.idsByDoc.get(existing.docId)?.delete(id);
  }

  indexDocument(doc: DocumentRecord): void {
    this.upsertRecord({
      id: `doc::${doc.id}`,
      kind: 'document',
      docId: doc.id,
      workspaceId: doc.workspaceId,
      title: doc.noteTitle || doc.name,
      text: `${doc.name} ${doc.tag}`,
    });
  }

  indexNote(doc: DocumentRecord, note: NoteRecord): void {
    this.upsertRecord({
      id: `note::${doc.id}`,
      kind: 'note',
      docId: doc.id,
      workspaceId: doc.workspaceId,
      title: doc.noteTitle || doc.name,
      text: note.content,
    });
  }

  indexChunks(doc: DocumentRecord, chunks: DocumentChunk[]): void {
    // Discard old chunk records for this doc first
    const existing = this.idsByDoc.get(doc.id);
    if (existing) {
      for (const id of Array.from(existing)) {
        if (id.startsWith('chunk::')) {
          this.removeRecord(id);
        }
      }
    }

    const title = doc.noteTitle || doc.name;
    for (const c of chunks) {
      this.upsertRecord({
        id: `chunk::${c.id}`,
        kind: 'chunk',
        docId: c.docId,
        workspaceId: c.workspaceId,
        title,
        text: c.text,
        page: c.page,
        section: c.section,
      });
    }
  }

  removeDocument(docId: string): void {
    const ids = this.idsByDoc.get(docId);
    if (!ids) return;
    for (const id of Array.from(ids)) {
      this.removeRecord(id);
    }
    this.idsByDoc.delete(docId);
  }

  hydrateAll(
    docs: DocumentRecord[],
    notes: NoteRecord[],
    chunks: DocumentChunk[],
  ): void {
    this.clear();
    const docMap = new Map<string, DocumentRecord>();
    for (const doc of docs) {
      docMap.set(doc.id, doc);
      this.indexDocument(doc);
    }
    for (const note of notes) {
      const doc = docMap.get(note.docId);
      if (doc) this.indexNote(doc, note);
    }
    const chunksByDoc = new Map<string, DocumentChunk[]>();
    for (const c of chunks) {
      const arr = chunksByDoc.get(c.docId) ?? [];
      arr.push(c);
      chunksByDoc.set(c.docId, arr);
    }
    for (const [docId, docChunks] of chunksByDoc) {
      const doc = docMap.get(docId);
      if (doc) this.indexChunks(doc, docChunks);
    }
  }

  search(
    query: string,
    options?: {
      docIds?: string[];
      workspaceId?: string;
      kinds?: Array<'chunk' | 'note' | 'document'>;
      limit?: number;
    },
  ): SearchHit[] {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const docIdSet = options?.docIds ? new Set(options.docIds) : null;
    const kindSet = options?.kinds ? new Set(options.kinds) : null;
    const limit = options?.limit ?? 20;

    const results = this.engine.search(trimmed, {
      combineWith: 'AND',
      filter: (res) => {
        const rec = this.recordsById.get(res.id);
        if (!rec) return false;
        if (docIdSet && !docIdSet.has(rec.docId)) return false;
        if (options?.workspaceId && rec.workspaceId !== options.workspaceId) return false;
        if (kindSet && !kindSet.has(rec.kind)) return false;
        return true;
      },
    });

    // Fall back to OR if strict AND returned nothing
    const finalResults =
      results.length > 0
        ? results
        : this.engine.search(trimmed, {
            combineWith: 'OR',
            filter: (res) => {
              const rec = this.recordsById.get(res.id);
              if (!rec) return false;
              if (docIdSet && !docIdSet.has(rec.docId)) return false;
              if (options?.workspaceId && rec.workspaceId !== options.workspaceId) return false;
              if (kindSet && !kindSet.has(rec.kind)) return false;
              return true;
            },
          });

    return finalResults.slice(0, limit).map((res) => {
      const rec = this.recordsById.get(res.id)!;
      return {
        kind: rec.kind,
        docId: rec.docId,
        workspaceId: rec.workspaceId,
        title: rec.title,
        snippet: makeSnippet(rec.text, trimmed),
        page: rec.page,
        section: rec.section,
        score: res.score,
      };
    });
  }
}
