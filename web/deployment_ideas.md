# Rsrch — Serverless SolidJS & Deployment Architecture

This document outlines the architecture and implementation plan for rebuilding **Rsrch** as a **100% client-side SolidJS web application** hosted on static edge infrastructure ($0/month) with **no backend database** — keeping all PDFs, notes, LaTeX projects, assets, and chats in user browser storage.

---

## 1. Complete Serverless Web Version (Zero-Backend, Client-Side Only)

A static single-page application (SPA) served from **Cloudflare Pages** (recommended) or Vercel where **100% of user data, PDFs, notes, assets, and workspaces remain inside the user's browser**.

### Storage Architecture: `localStorage` vs. `IndexedDB` vs. `OPFS`

| Storage Engine | Size Limit | Supported Types | Ideal For |
|---|---|---|---|
| **`localStorage`** | ~5 MB total | Strings (UTF-16) | UI theme, sidebar dimensions, active workspace/doc ID, panel layout |
| **`IndexedDB`** (`Dexie` / `idb`) | Gigabytes (up to ~80% free disk) | Binary Blobs, Objects, ArrayBuffers | Workspaces, document metadata, notes, chats, assets, search chunks, and **raw PDF files** |
| **`OPFS` / Cache Storage** | Gigabytes | Virtual filesystem / cached binaries | Caching the ~30 MB WASM TeX Live bundle (or optional `sqlite3-wasm` DB) |

> **Critical Rules:**
> 1. Never store PDFs in `localStorage` — a single 15 MB PDF exceeds the ~5 MB quota and throws `QuotaExceededError`. Store PDFs and compiled builds as raw `Blob`/`ArrayBuffer` in **IndexedDB** and serve them via transient `URL.createObjectURL(blob)` (revoked on doc switch/unmount).
> 2. Call `navigator.storage.persist()` on first write to protect IndexedDB from browser eviction under disk pressure (especially on Safari/iOS).

---

## 2. Replacing `backend/` with Browser-Native Modules

Everything currently handled by FastAPI + Python maps cleanly to framework-agnostic TypeScript and Web Workers:

| Current Backend (`backend/`) | Serverless Browser Replacement | Notes |
|---|---|---|
| `database.py` (SQLite + FTS5) | **IndexedDB** (`Dexie` or `idb`) + **`MiniSearch`** | Stores workspaces, docs, notes, chats, messages, assets, and `pdf_blobs`. `MiniSearch` (~7 KB) replaces SQLite FTS5 for instant offline full-text search. |
| `server.py` PDF upload + `PyMuPDF` + `chunker.py` | **`pdfjs-dist` in a Web Worker** + ported `chunker.ts` | Extracts page text off the main thread on drop/upload and stores chunks in IndexedDB. |
| `backend/ai/*` (DSPy + Gemini) | **Direct Gemini REST API** (`fetch` + SSE streaming) | Browser-native BYOK via `:streamGenerateContent?alt=sse`. Port `validators.py` and `citations.py` to TS for `/latex` and `/fix` validation loops. |
| `compiler.py` (Tectonic) + `diagnostics.py` | **`corca-ai/wasmtex` (`wasmtex/headless`) in a Web Worker** + ported `diagnostics.ts` | Compiles `.tex` + virtual workspace assets (`references.bib`, figures) in memory with built-in SyncTeX. |
| Local filesystem backup | **`.zip` Export / Import** (`fflate` or `jszip`) | Bundles all workspaces, notes, assets, and PDF blobs into a portable archive for backup and cross-device transfer. |

### Direct Gemini AI Integration (BYOK + SSE Streaming)

Google Gemini's REST API supports browser CORS directly. Pass the user's API key via the **`x-goog-api-key` header** (never in the URL query string, which leaks into logs/history):

```typescript
const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`;
const response = await fetch(endpoint, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-goog-api-key': apiKey,
  },
  body: JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: chatHistoryWithQuestion,
    generationConfig: { temperature },
  }),
});
```

In SolidJS, appending streamed SSE tokens directly to a signal updates a single text node with zero Virtual DOM diffing.

---

## 3. SolidJS Migration & Codebase Reusability Breakdown

A large portion of the existing codebase is already framework-agnostic or translates cleanly to SolidJS:

| Layer | Current Code | Porting Effort | Migration Strategy |
|---|---|---|---|
| **Utils, Types, CSS** | `src/utils/*`, `src/types/*`, `src/index.css` | **~5% (Drop-in)** | Pure TS + CSS variables. `synctex.ts`, `citations.ts`, `storage.ts`, `search.ts`, `dom.ts` transfer almost untouched. |
| **Editors** | `CodeMirrorLatexEditor`, `LiveMarkdownEditor`, `katexDecoration` | **~15% (Cleaner in Solid)** | CodeMirror 6 and `contenteditable` are imperative DOM. Solid's `onMount`/`onCleanup` removes React `useRef` and debounce-sync friction. |
| **UI Chrome & Panels** | 18 components (`Sidebar`, `ChatPanel`, `Modals`, `SettingsModal`, etc.) | **~20% (Mechanical)** | 1:1 port to `createSignal`/`createStore`, `<For>`, `<Show>`. Drop `framer-motion` for native CSS transitions (saves ~35 KB gz); swap `react-markdown` for `unified` + `remark`/`rehype`. |
| **PDF Viewer (`DocViewer.tsx`)** | ~1,050 lines coupled to `@embedpdf/*/react` | **~30% (Main UI bottleneck)** | `@embedpdf` has no official SolidJS wrapper. Choose between Option A (`pdfjs-dist`) or Option B (vanilla `@embedpdf/core`) below. |
| **Client Core (`src/core/`)** | Replaces `backend/` | **~30% (Pure TS + Workers)** | Framework-agnostic IndexedDB, Web Workers, Gemini SSE, and WASM LaTeX. |

### PDF Viewer Strategy in SolidJS (Key Architectural Choice)

- **Option A — `pdfjs-dist` Canvas + Text Layer (Recommended for smallest bundle & full control):**
  - One library handles both PDF rendering *and* Web Worker text extraction.
  - Eliminates the 4.6 MB `pdfium.wasm` payload.
  - Gives direct control over SyncTeX highlight overlays and IndexedDB-backed annotations.
- **Option B — Vanilla `@embedpdf/core` + Plugins:**
  - Preserves PDFium rendering fidelity by wrapping `@embedpdf/core`'s plugin capabilities in Solid signals.
  - Heavier bundle (`pdfium.wasm` + `pdfjs-dist` unless text is extracted via PDFium) and more glue code.

---

## 4. Client-Side LaTeX WASM Engine Evaluation

| Evaluation Criteria | 🥇 `corca-ai/wasmtex` | 🥈 `TeXlyre/texlyre-busytex` | 🥉 `tectonic-wasm` (`nl5887`) |
|---|---|---|---|
| **Underlying Engine** | TeX Live (pdfLaTeX, XeLaTeX, LuaLaTeX) | BusyTeX (TeX Live multi-call WASM) | Tectonic (XeTeX fork in Rust/C++) |
| **Interactive SyncTeX** | 🏆 **Built-in (`wasmtex/synctex`)** — 2-way coordinate ↔ line mapping | ⚠️ Outputs `.synctex.gz` (uses existing `synctex.ts`) | ❌ **Unsupported** |
| **Project Status** | 🟢 **Actively maintained** (powers CorTeX) | 🟢 **Actively maintained** (powers TeXlyre) | 🔴 **Stale / Experimental** |
| **Package Support** | Full standard TeX Live bundles | Modular data packages (`texlive-basic.js`) | Restricted static bundle |
| **Bibliographies** | Multi-pass engine compilation | 🏆 Dedicated **`biber`** & **`bibtex8`** WASM binaries | Barebones / unreliable |
| **Editor API** | 🏆 **`wasmtex/headless`** (DOM-free virtual filesystem) | `BusyTexRunner` (Web Worker runner) | Basic string compile function |

---

## 5. Hosting & Critical Gotchas

1. **Use Cloudflare Pages over GitHub Pages:**
   WASM engines using `SharedArrayBuffer` / pthreads require cross-origin isolation headers. Cloudflare Pages supports this natively via `public/_headers`:
   ```text
   /*
     Cross-Origin-Opener-Policy: same-origin
     Cross-Origin-Embedder-Policy: require-corp
   ```
   GitHub Pages does not support custom response headers (requiring fragile Service Worker workarounds).
2. **Optional Dual-Driver Compatibility:**
   If local Python backend support is still desired alongside the pure web version, expose a unified `StorageDriver` interface (`HttpStorageDriver` when `/api/health` responds, automatic fallback to `IndexedDbStorageDriver` in static deployments).
3. **Data Durability:**
   Pair `navigator.storage.persist()` with prominent **Export Workspace (.zip)** and **Import Backup (.zip)** actions so users always own portable copies of their data.

---

## 6. Architectural Comparison Matrix

| Characteristic | Standalone Binary (PyInstaller) | Launcher Scripts (`run.bat` / `run.sh`) | Serverless SolidJS Web App (Client WASM) |
|---|---|---|---|
| **Hosting Cost** | $0 (Local) | $0 (Local) | **$0/month** (Cloudflare Pages) |
| **Prerequisites** | None | Python 3.11+ | **None** (Any modern browser) |
| **User Setup Time** | Download & Click | 1 click / command | **Instant** (Open URL) |
| **Bundle / Asset Size** | 200 MB+ per OS | ~20 MB repo + venv | **~7 KB runtime** + app code + cached WASM TeX |
| **Data Privacy** | 100% Local | 100% Local | **100% Local** (Browser IndexedDB) |
| **Offline Capability** | Yes | Yes | **Yes** (PWA + Cache Storage) |
| **Full LaTeX + SyncTeX** | Yes (Host Tectonic) | Yes (Host Tectonic) | **Yes** (`wasmtex` / `busytex` in Web Worker) |
| **AI Streaming UX** | Non-streaming proxy | Non-streaming proxy | **Direct SSE streaming + zero-VDOM Solid signals** |
| **Maintenance Burden** | High (CI + Notarization) | Minimal | **Lowest** (Zero backend infrastructure) |

---

## 7. Phased Implementation Roadmap (Engine-First, UI-Second)

Build the framework-agnostic client engine first so the storage, search, AI, and LaTeX layers are testable independently of the UI rewrite:

### Phase 1 — Framework-Agnostic Client Core (`src/core/`)
- `db.ts`: IndexedDB schema (`workspaces`, `documents`, `pdf_blobs`, `notes`, `assets`, `chats`, `messages`, `chunks`, `settings`), `navigator.storage.persist()`, and `.zip` Export/Import (`fflate`).
- `workers/pdf.worker.ts`: `pdfjs-dist` page text extraction + ported `chunker.ts` + `MiniSearch` full-text index.
- `ai.ts`: Direct Gemini SSE streaming client (`x-goog-api-key`), grounded QA context builder, and `/latex` + `/fix` flows with ported `validators.ts` and `citations.ts`.
- `workers/latex.worker.ts`: `wasmtex/headless` (or `texlyre-busytex`) compiler with virtual workspace asset mounting, WASM asset caching, ported `diagnostics.ts`, and SyncTeX output.

### Phase 2 — SolidJS + Vite Shell
- Scaffold SolidJS + Vite + TypeScript, bring over `src/index.css` and `src/utils/*`.
- Implement reactive Solid stores (`workspacesStore`, `notesStore`, `layoutStore`, `settingsStore`) bound directly to `src/core/`.

### Phase 3 — Editors & PDF Viewer
- Mount `CodeMirrorLatexEditor` (with `katexDecoration.ts` + `latexAutocomplete.ts`) and `LiveMarkdownEditor` cleanly via `onMount`/`onCleanup`.
- Build Solid `DocViewer` (`pdfjs-dist` canvas/text/annotation layers or vanilla `@embedpdf/core`) wired to IndexedDB `Blob` URLs, SyncTeX jump/pulse, and persisted highlights.

### Phase 4 — Panels, Modals & Static Deployment
- Port remaining panels (`Sidebar`, `TopBar`, `ChatPanel`, `NotesPanel`, `AssetsPanel`, `BibtexPanel`, `WorkspaceOverview`, `SettingsModal`, `Modals`, `KeyboardShortcutsModal`) with native CSS transitions (no `framer-motion`).
- Add `public/_headers` (COOP/COEP) and PWA service worker caching, build with `vite build`, and deploy `dist/` to **Cloudflare Pages**.
