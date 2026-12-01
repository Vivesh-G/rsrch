import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS } from '../config/defaults';
import { api } from '../services/api';
import type { Workspace } from '../types';
import { buildStarterNote, findDocById, getDocDisplayName, isLatexDoc, normalizeQuoteText } from '../utils/document';
import { emitEvent } from '../utils/events';
import { readRawStored, removeStored, STORAGE_KEYS, writeRawStored } from '../utils/storage';

interface UseNotesOptions {
  activeDocId: string | null;
  activeDocName: string;
  activeDocIdRef: React.MutableRefObject<string | null>;
  workspacesRef: React.MutableRefObject<Workspace[]>;
  autoCompileDelay: number | undefined;
}

export function useNotes({
  activeDocId,
  activeDocName,
  activeDocIdRef,
  workspacesRef,
  autoCompileDelay,
}: UseNotesOptions) {
  const [notesCache, setNotesCache] = useState<Record<string, string>>({});
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'idle' | 'error'>('idle');
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);

  const notesCacheRef = useRef<Record<string, string>>({});
  notesCacheRef.current = notesCache;
  const noteSaveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const dirtyDocsRef = useRef<Set<string>>(new Set());
  const editedDocsRef = useRef<Set<string>>(new Set());
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoCompileDelayRef = useRef(autoCompileDelay ?? DEFAULT_SETTINGS.auto_compile_delay);
  autoCompileDelayRef.current = autoCompileDelay ?? DEFAULT_SETTINGS.auto_compile_delay;

  useEffect(() => {
    const timers = noteSaveTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
      if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    };
  }, []);

  const flashSaveStatus = useCallback((status: 'saved' | 'error', durationMs: number) => {
    setSaveStatus(status);
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => setSaveStatus('idle'), durationMs);
  }, []);

  const compileLatex = useCallback(async (docId: string): Promise<boolean> => {
    const targetDoc = findDocById(workspacesRef.current, docId);
    if (!isLatexDoc(targetDoc)) return true;

    const res = await api.compileDocument(docId);
    if (res?.status === 'success') {
      api.invalidateSynctexCache(docId);
      emitEvent('latex-compiled', { docId });
      emitEvent('latex-errors', { docId, errors: [] });
      return true;
    }
    if (res?.status === 'error' || res?.status === 'timeout') {
      const errors = res.diagnostics ?? [];
      console.warn('LaTeX compile returned diagnostics:', errors);
      emitEvent('latex-errors', { docId, errors });
      return false;
    }
    return true;
  }, [workspacesRef]);

  // Load note for active document — use localStorage optimistically, then always
  // reconcile with backend if the user hasn't edited this doc yet.
  useEffect(() => {
    if (!activeDocId) return;

    const cachedLocal = readRawStored(STORAGE_KEYS.noteForDoc(activeDocId));
    if (notesCacheRef.current[activeDocId] === undefined && cachedLocal !== null) {
      setNotesCache((prev) =>
        prev[activeDocId] !== undefined ? prev : { ...prev, [activeDocId]: cachedLocal },
      );
    }

    if (dirtyDocsRef.current.has(activeDocId)) return;

    let cancelled = false;
    api
      .getNote(activeDocId)
      .then((data) => {
        if (cancelled || editedDocsRef.current.has(activeDocId)) return;
        let content: string;
        if (typeof data?.content === 'string') {
          if (data.content === '' && !data.updated_at && cachedLocal === null) {
            content = buildStarterNote(activeDocName);
          } else {
            content = data.content;
          }
        } else {
          content = cachedLocal !== null ? cachedLocal : buildStarterNote(activeDocName);
        }
        setNotesCache((prev) => (prev[activeDocId] === content ? prev : { ...prev, [activeDocId]: content }));
      })
      .catch(() => {
        if (cancelled || editedDocsRef.current.has(activeDocId)) return;
        if (cachedLocal !== null || notesCacheRef.current[activeDocId] !== undefined) return;
        const fallback = buildStarterNote(activeDocName);
        setNotesCache((prev) =>
          prev[activeDocId] !== undefined ? prev : { ...prev, [activeDocId]: fallback },
        );
      });

    return () => {
      cancelled = true;
    };
  }, [activeDocId, activeDocName]);

  const handleNoteChange = useCallback(
    (newContent: string) => {
      const id = activeDocIdRef.current;
      if (!id) return;
      editedDocsRef.current.add(id);
      dirtyDocsRef.current.add(id);
      setNotesCache((prev) => (prev[id] === newContent ? prev : { ...prev, [id]: newContent }));
      writeRawStored(STORAGE_KEYS.noteForDoc(id), newContent);

      const delay = autoCompileDelayRef.current === 0 ? 800 : (autoCompileDelayRef.current || DEFAULT_SETTINGS.auto_compile_delay);
      const existingTimer = noteSaveTimersRef.current.get(id);
      if (existingTimer) clearTimeout(existingTimer);

      const timer = setTimeout(async () => {
        noteSaveTimersRef.current.delete(id);
        const latestContent = notesCacheRef.current[id] ?? newContent;
        if (activeDocIdRef.current === id) {
          setSaveStatus('saving');
        }
        try {
          await api.saveNote(id, latestContent);
          if (notesCacheRef.current[id] === latestContent) {
            dirtyDocsRef.current.delete(id);
          }
          let compileOk = true;
          if (autoCompileDelayRef.current !== 0) {
            compileOk = await compileLatex(id);
          }
          if (activeDocIdRef.current === id) {
            setLastSavedTime(
              new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
            );
            flashSaveStatus(compileOk ? 'saved' : 'error', compileOk ? 2500 : 4000);
          }
        } catch (err) {
          console.warn('Save or compile failed', err);
          if (activeDocIdRef.current === id) {
            flashSaveStatus('error', 4000);
          }
        }
      }, delay);
      noteSaveTimersRef.current.set(id, timer);
    },
    [activeDocIdRef, compileLatex, flashSaveStatus],
  );

  // Flush all pending dirty note saves when tab becomes hidden.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') return;
      for (const [docId, timer] of noteSaveTimersRef.current.entries()) {
        clearTimeout(timer);
        noteSaveTimersRef.current.delete(docId);
      }
      for (const docId of Array.from(dirtyDocsRef.current)) {
        const content = notesCacheRef.current[docId];
        if (content !== undefined) {
          writeRawStored(STORAGE_KEYS.noteForDoc(docId), content);
          api.saveNote(docId, content).catch(() => {});
        }
        dirtyDocsRef.current.delete(docId);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  const handleAddToNoteFromPdf = useCallback(
    (quoteText: string, pageNumber: number) => {
      const id = activeDocIdRef.current;
      if (!id) return;
      const cleanQuote = normalizeQuoteText(quoteText);
      if (!cleanQuote) return;

      const targetDoc = findDocById(workspacesRef.current, id);
      const docTitle = getDocDisplayName(targetDoc, 'Document');
      const currentNote =
        notesCacheRef.current[id] !== undefined
          ? notesCacheRef.current[id]
          : buildStarterNote(docTitle);
      const updatedNote = `${currentNote ? currentNote.trimEnd() : ''}\n\n> "${cleanQuote}" [p. ${pageNumber}]\n`;

      editedDocsRef.current.add(id);
      setNotesCache((prev) => (prev[id] === updatedNote ? prev : { ...prev, [id]: updatedNote }));
      writeRawStored(STORAGE_KEYS.noteForDoc(id), updatedNote);
      api.saveNote(id, updatedNote).catch(() => {});
    },
    [activeDocIdRef, workspacesRef],
  );

  const handleManualSave = useCallback(
    async (overrideContent?: string) => {
      const id = activeDocIdRef.current;
      if (!id) return;
      const existingTimer = noteSaveTimersRef.current.get(id);
      if (existingTimer) {
        clearTimeout(existingTimer);
        noteSaveTimersRef.current.delete(id);
      }
      const contentToSave =
        overrideContent !== undefined ? overrideContent : notesCacheRef.current[id] ?? '';

      editedDocsRef.current.add(id);
      setSaveStatus('saving');
      writeRawStored(STORAGE_KEYS.noteForDoc(id), contentToSave);

      let saveOk = true;
      let compileOk = true;
      try {
        await api.saveNote(id, contentToSave);
        dirtyDocsRef.current.delete(id);
      } catch (err) {
        saveOk = false;
        compileOk = false;
        console.warn('API saveNote failed, saved locally:', err);
      }

      if (saveOk) {
        try {
          compileOk = await compileLatex(id);
        } catch (err) {
          compileOk = false;
          console.warn('API compileDocument failed:', err);
        }
      }

      if (saveOk) {
        setLastSavedTime(
          new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
        );
      }
      flashSaveStatus(saveOk && compileOk ? 'saved' : 'error', saveOk && compileOk ? 3000 : 4000);
    },
    [activeDocIdRef, compileLatex, flashSaveStatus],
  );

  // Global Ctrl+S / Cmd+S handler
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleManualSave();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [handleManualSave]);

  const seedNotes = useCallback((notes: Record<string, string>) => {
    setNotesCache((prev) => ({ ...prev, ...notes }));
  }, []);

  const clearNote = useCallback((docId: string) => {
    const timer = noteSaveTimersRef.current.get(docId);
    if (timer) {
      clearTimeout(timer);
      noteSaveTimersRef.current.delete(docId);
    }
    dirtyDocsRef.current.delete(docId);
    editedDocsRef.current.delete(docId);
    setNotesCache((prev) => {
      if (!(docId in prev)) return prev;
      const copy = { ...prev };
      delete copy[docId];
      return copy;
    });
    removeStored(STORAGE_KEYS.noteForDoc(docId));
  }, []);

  return {
    notesCache,
    saveStatus,
    lastSavedTime,
    handleNoteChange,
    handleManualSave,
    handleAddToNoteFromPdf,
    seedNotes,
    clearNote,
  };
}
