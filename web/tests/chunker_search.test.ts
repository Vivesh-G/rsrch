import { describe, expect, it } from 'vitest';
import { chunkPages, detectSectionTitle, splitAtParagraphs } from '../src/core/chunker';
import { ClientSearchIndex } from '../src/core/search';
import type { DocumentChunk, DocumentRecord } from '../src/core/types';

describe('chunker & ClientSearchIndex', () => {
  it('detects section headings without false positives on prose or short acronyms', () => {
    expect(detectSectionTitle('1. Introduction\nSome text')).toBe('1. Introduction');
    expect(detectSectionTitle('ABSTRACT\nWe study...')).toBe('ABSTRACT');
    expect(detectSectionTitle('Related Work\nPrior methods...')).toBe('Related Work');
    expect(detectSectionTitle('NLP\nBody text')).toBeNull();
    expect(detectSectionTitle('This is a normal sentence ending with a period.')).toBeNull();
  });

  it('strictly bounds chunk sizes even with overlap', () => {
    const paraA = 'Alpha sentence one. '.repeat(25);
    const paraB = 'Beta sentence two. '.repeat(25);
    const chunks = splitAtParagraphs(`${paraA}\n\n${paraB}`, 300, 80);
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(300);
    }
  });

  it('indexes and searches documents, notes, and chunks via MiniSearch', () => {
    const search = new ClientSearchIndex();
    const doc: DocumentRecord = {
      id: 'doc_1',
      workspaceId: 'ws_1',
      name: 'transformer.pdf',
      docType: 'pdf',
      tag: 'Uploaded',
      noteTitle: 'Attention Is All You Need',
      pageCount: 2,
      sizeBytes: 1024,
      chunksIndexed: true,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const raw = chunkPages([
      '1. Introduction\nMulti-head self-attention enables parallel sequence modeling.',
      '2. Experiments\nBLEU score reached 28.4 on WMT 2014 English-to-German.',
    ]);
    const chunks: DocumentChunk[] = raw.map((c, idx) => ({
      id: `${doc.id}::${idx}`,
      docId: doc.id,
      workspaceId: doc.workspaceId,
      chunkIndex: idx,
      page: c.page,
      section: c.section,
      text: c.text,
    }));

    search.hydrateAll([doc], [], chunks);

    const hits = search.search('BLEU German', { docIds: ['doc_1'], kinds: ['chunk'] });
    expect(hits.length).toBe(1);
    expect(hits[0].page).toBe(2);
    expect(hits[0].section).toBe('2. Experiments');

    search.removeDocument('doc_1');
    expect(search.search('BLEU')).toEqual([]);
  });
});
