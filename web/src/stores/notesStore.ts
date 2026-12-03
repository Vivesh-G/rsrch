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

    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const dirtyDocs = new Set<string>();

    const clearTimer = (docId: string) => {
      const t = timers.get(docId);
      if (t) { clearTimeout(t); timers.delete(docId); }
    };

    const loadNote = async (docId: string): Promise<string> => {
      const content = (await driverFn().getNote(docId))?.content ?? '';
      if (!dirtyDocs.has(docId)) setNotesByDoc(docId, content);
      return content;
    };

    const persistDocNow = async (docId: string): Promise<boolean> => {
      clearTimer(docId);
      dirtyDocs.delete(docId);
      setSaveStatus('saving');
      try {
        await driverFn().saveNote(docId, notesByDoc[docId] ?? '');
        setSaveStatus('saved');
        setLastSavedTime(new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
        return true;
      } catch {
        setSaveStatus('error');
        return false;
      }
    };

    const updateNote = (docId: string, content: string, debounceMs = 400) => {
      setNotesByDoc(docId, content);
      dirtyDocs.add(docId);
      setSaveStatus('saving');
      clearTimer(docId);
      timers.set(docId, setTimeout(() => { timers.delete(docId); void persistDocNow(docId); }, debounceMs));
    };

    const flushAllPending = async () => {
      await Promise.all(Array.from(dirtyDocs, (id) => persistDocNow(id)));
    };

    const compileLatex = async (docId: string): Promise<BuildResult> => {
      if (dirtyDocs.has(docId)) await persistDocNow(docId);
      setIsCompiling(true);
      try {
        const result = await driverFn().compileLatex(docId);
        const { pdfBytes: _, ...light } = result;
        void _;
        setBuildResults(docId, light);
        if (result.status === 'success') setPdfRevisions(docId, (v) => (v ?? 0) + 1);
        return result;
      } finally {
        setIsCompiling(false);
      }
    };

    const evictDoc = (docId: string) => {
      clearTimer(docId);
      dirtyDocs.delete(docId);
      setNotesByDoc(docId, undefined as unknown as string);
      setBuildResults(docId, undefined);
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && dirtyDocs.size > 0) void flushAllPending();
      });
    }

    return {
      notesByDoc, saveStatus, lastSavedTime, isCompiling, buildResults, pdfRevisions,
      loadNote, updateNote, persistDocNow, flushAllPending, compileLatex, evictDoc,
    };
  });
}

export const notesStore = createNotesStore();
