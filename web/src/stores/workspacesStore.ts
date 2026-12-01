import { batch, createMemo, createRoot, createSignal } from 'solid-js';
import type { ClientStorageDriver } from '../core/storageDriver';
import type { DocumentRecord, SearchHit, WorkspaceWithDocs } from '../core/types';
import { getDriver } from './driver';

const DEFAULT_LATEX_TEMPLATE = `\\documentclass{article}
\\usepackage{amsmath, amssymb}
\\title{Untitled Paper}
\\author{Researcher}
\\date{\\today}

\\begin{document}
\\maketitle

\\section{Introduction}
Write your paper here.

\\end{document}
`;

export function createWorkspacesStore(driverFn: () => ClientStorageDriver = getDriver) {
  return createRoot(() => {
    const [workspaces, setWorkspaces] = createSignal<WorkspaceWithDocs[]>([]);
    const [activeWorkspaceId, setActiveWorkspaceId] = createSignal<string | null>(null);
    const [activeDocId, setActiveDocId] = createSignal<string | null>(null);
    const [searchQuery, setSearchQuerySignal] = createSignal('');
    const [searchHits, setSearchHits] = createSignal<SearchHit[]>([]);
    const [loading, setLoading] = createSignal(false);

    const activeWorkspace = createMemo(
      () => workspaces().find((w) => w.id === activeWorkspaceId()) ?? null,
    );

    const allDocuments = createMemo(() =>
      workspaces().flatMap((w) => w.docs),
    );

    const activeDoc = createMemo<DocumentRecord | null>(() => {
      const id = activeDocId();
      if (!id) return null;
      return allDocuments().find((d) => d.id === id) ?? null;
    });

    const loadWorkspaces = async () => {
      setLoading(true);
      try {
        let list = await driverFn().listWorkspaces();
        if (list.length === 0) {
          const initial = await driverFn().createWorkspace('My Workspace');
          list = [initial];
        }
        batch(() => {
          setWorkspaces(list);
          if (!activeWorkspaceId() || !list.some((w) => w.id === activeWorkspaceId())) {
            setActiveWorkspaceId(list[0]?.id ?? null);
          }
          const currentDocId = activeDocId();
          const allDocs = list.flatMap((w) => w.docs);
          if (currentDocId && !allDocs.some((d) => d.id === currentDocId)) {
            setActiveDocId(allDocs[0]?.id ?? null);
          }
        });
      } finally {
        setLoading(false);
      }
    };

    const createWorkspace = async (name: string) => {
      const created = await driverFn().createWorkspace(name);
      batch(() => {
        setWorkspaces((prev) => [...prev, created]);
        setActiveWorkspaceId(created.id);
      });
      return created;
    };

    const renameWorkspace = async (id: string, name: string) => {
      const updated = await driverFn().updateWorkspace(id, { name });
      if (!updated) return null;
      setWorkspaces((prev) => prev.map((w) => (w.id === id ? updated : w)));
      return updated;
    };

    const toggleWorkspaceExpand = async (id: string) => {
      const target = workspaces().find((w) => w.id === id);
      if (!target) return;
      const updated = await driverFn().updateWorkspace(id, { expanded: !target.expanded });
      if (!updated) return;
      setWorkspaces((prev) => prev.map((w) => (w.id === id ? updated : w)));
    };

    const deleteWorkspace = async (id: string) => {
      const deletedDocIds = await driverFn().deleteWorkspace(id);
      const deletedSet = new Set(deletedDocIds);
      const nextList = workspaces().filter((w) => w.id !== id);
      batch(() => {
        setWorkspaces(nextList);
        if (activeWorkspaceId() === id) {
          setActiveWorkspaceId(nextList[0]?.id ?? null);
        }
        if (activeDocId() && deletedSet.has(activeDocId()!)) {
          const fallbackDoc = nextList.flatMap((w) => w.docs)[0]?.id ?? null;
          setActiveDocId(fallbackDoc);
        }
      });
      return deletedDocIds;
    };

    const uploadPdfFiles = async (workspaceId: string, files: File[]) => {
      const created: DocumentRecord[] = [];
      for (const file of files) {
        if (!file.name.toLowerCase().endsWith('.pdf')) continue;
        const doc = await driverFn().uploadPdf(workspaceId, file);
        created.push(doc);
      }
      if (created.length > 0) {
        const refreshed = await driverFn().listWorkspaces();
        batch(() => {
          setWorkspaces(refreshed);
          setActiveWorkspaceId(workspaceId);
          setActiveDocId(created[0].id);
        });
      }
      return created;
    };

    const createLatexDoc = async (
      workspaceId: string,
      name: string,
      initialSource: string = DEFAULT_LATEX_TEMPLATE,
    ) => {
      const doc = await driverFn().createLatexDocument(workspaceId, name, initialSource);
      const refreshed = await driverFn().listWorkspaces();
      batch(() => {
        setWorkspaces(refreshed);
        setActiveWorkspaceId(workspaceId);
        setActiveDocId(doc.id);
      });
      return doc;
    };

    const deleteDocument = async (docId: string) => {
      const ok = await driverFn().deleteDocument(docId);
      if (!ok) return false;
      const refreshed = await driverFn().listWorkspaces();
      batch(() => {
        setWorkspaces(refreshed);
        if (activeDocId() === docId) {
          const fallback = refreshed.flatMap((w) => w.docs)[0]?.id ?? null;
          setActiveDocId(fallback);
        }
      });
      return true;
    };

    const updateDocumentTag = async (docId: string, tag: string) => {
      const clean = tag.trim().slice(0, 30);
      if (!clean) return null;
      const updated = await driverFn().db.updateDocument(docId, { tag: clean });
      if (!updated) return null;
      setWorkspaces((prev) =>
        prev.map((w) => ({
          ...w,
          docs: w.docs.map((d) => (d.id === docId ? updated : d)),
        })),
      );
      return updated;
    };

    const setSearchQuery = async (query: string) => {
      setSearchQuerySignal(query);
      if (!query.trim()) {
        setSearchHits([]);
        return;
      }
      const hits = await driverFn().searchAll(query, { limit: 25 });
      if (searchQuery() === query) {
        setSearchHits(hits);
      }
    };

    return {
      workspaces,
      activeWorkspaceId,
      setActiveWorkspaceId,
      activeDocId,
      setActiveDocId,
      activeWorkspace,
      allDocuments,
      activeDoc,
      searchQuery,
      setSearchQuery,
      searchHits,
      loading,
      loadWorkspaces,
      createWorkspace,
      renameWorkspace,
      toggleWorkspaceExpand,
      deleteWorkspace,
      uploadPdfFiles,
      createLatexDoc,
      deleteDocument,
      updateDocumentTag,
    };
  });
}

export const workspacesStore = createWorkspacesStore();
