import { createRoot, createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
import type { ClientStorageDriver } from '../core/storageDriver';
import type { BuildResult } from '../core/types';
import { getDriver } from './driver';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export function createNotesStore(driverFn: () => ClientStorageDriver = getDriver) {
  return createRoot(() => {
    const [notesByDoc, setNotesByDoc] = createStore<Record<string, string>>({});
    const [saveStatus, setSaveStatus] = createSignal<SaveStatus>('idle');
    const [lastSavedTime, setLastSavedTime] = createSignal<string | null>(null);
    const [isCompiling, setIsCompiling] = createSignal(false);
    const [buildResults, setBuildResults] = createStore<Record<string, BuildResult | undefined>>({});
    const [pdfRevisions, setPdfRevisions] = createStore<Record<string, number>>({});

    // Per-document debounce timers so fast doc switches never drop saves
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const dirtyDocs = new Set<string>();

    const loadNote = async (docId: string): Promise<string> => {
      const record = await driverFn().getNote(docId);
      const content = record?.content ?? '';
      if (!dirtyDocs.has(docId)) {
        setNotesByDoc(docId, content);
      }
      return content;
    };

    const persistDocNow = async (docId: string): Promise<boolean> => {
      const timer = timers.get(docId);
      if (timer) {
        clearTimeout(timer);
        timers.delete(docId);
      }
      const content = notesByDoc[docId] ?? '';
      dirtyDocs.delete(docId);
      setSaveStatus('saving');
      try {
        await driverFn().saveNote(docId, content);
        setSaveStatus('saved');
        setLastSavedTime(
          new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
        );
        return true;
      } catch {
        setSaveStatus('error');
        return false;
      }
    };

    const updateNote = (docId: string, content: string, debounceMs: number = 400) => {
      setNotesByDoc(docId, content);
      dirtyDocs.add(docId);
      setSaveStatus('saving');

      const existing = timers.get(docId);
      if (existing) clearTimeout(existing);

      const handle = setTimeout(() => {
        timers.delete(docId);
        void persistDocNow(docId);
      }, debounceMs);
      timers.set(docId, handle);
    };

    const flushAllPending = async () => {
      const pending = Array.from(dirtyDocs);
      await Promise.all(pending.map((id) => persistDocNow(id)));
    };

    const compileLatex = async (docId: string): Promise<BuildResult> => {
      if (dirtyDocs.has(docId)) {
        await persistDocNow(docId);
      }
      setIsCompiling(true);
      try {
        const result = await driverFn().compileLatex(docId);
        // Strip raw pdfBytes from reactive store — PDF lives in IndexedDB `pdf_blobs`
        // (avoids duplicating multi-MB Uint8Arrays in Solid's store proxy).
        const { pdfBytes: _omitBytes, ...lightResult } = result;
        void _omitBytes;
        setBuildResults(docId, lightResult);
        if (result.status === 'success') {
          setPdfRevisions(docId, (v) => (v ?? 0) + 1);
        }
        return result;
      } finally {
        setIsCompiling(false);
      }
    };

    const evictDoc = (docId: string) => {
      const timer = timers.get(docId);
      if (timer) {
        clearTimeout(timer);
        timers.delete(docId);
      }
      dirtyDocs.delete(docId);
      setNotesByDoc(docId, undefined as unknown as string);
      setBuildResults(docId, undefined);
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && dirtyDocs.size > 0) {
          void flushAllPending();
        }
      });
    }

    return {
      notesByDoc,
      saveStatus,
      lastSavedTime,
      isCompiling,
      buildResults,
      pdfRevisions,
      loadNote,
      updateNote,
      persistDocNow,
      flushAllPending,
      compileLatex,
      evictDoc,
    };
  });
}

export const notesStore = createNotesStore();
