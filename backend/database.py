import asyncio
import json
import logging
import os
import re
import shutil
import time
import uuid
from pathlib import Path
from typing import Iterable, List, Optional, Dict, Any
from contextlib import asynccontextmanager
import aiosqlite

from config import settings

logger = logging.getLogger("rsrch.db")

# Paths come from config.settings (single load, exe-friendly via
# RSRCH_DATA_DIR). Kept as module-level str aliases for backward compat.
DB_PATH = str(settings.db_path)

STARTER_NOTE_TEMPLATE = """## Getting started

Welcome! This is your note for this document.

- [ ] Summarize the main ideas
- [ ] Pull out key quotes
- [ ] Link related papers

> Tip: use **bold**, *italic*, `code`, and markdown shortcuts.
> Press Enter to move to the next line — formatting renders automatically."""


@asynccontextmanager
async def get_db():
    async with aiosqlite.connect(DB_PATH, timeout=30) as db:
        db.row_factory = aiosqlite.Row
        await db.execute("PRAGMA foreign_keys = ON;")
        try:
            await db.execute("PRAGMA busy_timeout = 5000;")
        except aiosqlite.Error:
            pass
        yield db


async def init_db():
    os.makedirs(os.path.dirname(DB_PATH) or ".", exist_ok=True)
    async with get_db() as db:
        # WAL mode is persistent on the database file; set once at init rather
        # than on every connection open.
        try:
            await db.execute("PRAGMA journal_mode = WAL;")
        except aiosqlite.Error:
            pass
        await db.execute("""
            CREATE TABLE IF NOT EXISTS workspaces (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                expanded INTEGER DEFAULT 1,
                created_at REAL NOT NULL
            );
        """)
        await db.execute("""
            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL,
                name TEXT NOT NULL,
                note_title TEXT,
                tag TEXT DEFAULT 'General',
                bookmarked INTEGER DEFAULT 0,
                added_at REAL NOT NULL,
                file_path TEXT,
                page_count INTEGER DEFAULT 1,
                doc_type TEXT DEFAULT 'pdf',
                FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
            );
        """)
        await db.execute("""
            CREATE TABLE IF NOT EXISTS notes (
                document_id TEXT PRIMARY KEY,
                content TEXT DEFAULT '',
                updated_at REAL NOT NULL,
                FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
            );
        """)
        try:
            await db.execute("ALTER TABLE documents ADD COLUMN extracted_text TEXT DEFAULT ''")
        except aiosqlite.OperationalError:
            pass

        try:
            await db.execute("ALTER TABLE documents ADD COLUMN doc_type TEXT DEFAULT 'pdf'")
        except aiosqlite.OperationalError:
            pass

        try:
            await db.execute("ALTER TABLE documents ADD COLUMN chunks_indexed INTEGER DEFAULT 0")
        except aiosqlite.OperationalError:
            pass

        await db.execute("""
            CREATE TABLE IF NOT EXISTS chats (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT 'New chat',
                document_id TEXT,
                created_at REAL NOT NULL,
                updated_at REAL NOT NULL
            );
        """)
        await db.execute("""
            CREATE TABLE IF NOT EXISTS chat_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id TEXT,
                document_id TEXT,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at REAL NOT NULL,
                cited_pages TEXT DEFAULT '[]'
            );
        """)
        await db.execute("""
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at REAL NOT NULL
            );
        """)
        await db.execute("""
            CREATE TABLE IF NOT EXISTS document_chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id TEXT NOT NULL,
                page INTEGER NOT NULL,
                section TEXT,
                text_content TEXT NOT NULL,
                FOREIGN KEY(document_id) REFERENCES documents(id) ON DELETE CASCADE
            );
        """)
        await db.execute("""
            CREATE VIRTUAL TABLE IF NOT EXISTS document_chunks_fts USING fts5(
                document_id UNINDEXED,
                page UNINDEXED,
                section,
                text_content,
                content='document_chunks',
                content_rowid='id'
            );
        """)
        await db.execute("""
            CREATE TRIGGER IF NOT EXISTS document_chunks_ai AFTER INSERT ON document_chunks BEGIN
              INSERT INTO document_chunks_fts(rowid, document_id, page, section, text_content) 
              VALUES (new.id, new.document_id, new.page, new.section, new.text_content);
            END;
        """)
        await db.execute("""
            CREATE TRIGGER IF NOT EXISTS document_chunks_ad AFTER DELETE ON document_chunks BEGIN
              INSERT INTO document_chunks_fts(document_chunks_fts, rowid, document_id, page, section, text_content) 
              VALUES('delete', old.id, old.document_id, old.page, old.section, old.text_content);
            END;
        """)
        await db.execute("""
            CREATE TRIGGER IF NOT EXISTS document_chunks_au AFTER UPDATE ON document_chunks BEGIN
              INSERT INTO document_chunks_fts(document_chunks_fts, rowid, document_id, page, section, text_content) 
              VALUES('delete', old.id, old.document_id, old.page, old.section, old.text_content);
              INSERT INTO document_chunks_fts(rowid, document_id, page, section, text_content) 
              VALUES (new.id, new.document_id, new.page, new.section, new.text_content);
            END;
        """)
        # Indexes for the hot paths
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_documents_workspace ON documents(workspace_id, added_at)"
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_documents_name ON documents(name)"
        )
        await db.execute(
            "CREATE INDEX IF NOT EXISTS idx_document_chunks_doc_id ON document_chunks(document_id)"
        )
        await _ensure_chat_schema(db)
        await db.commit()

        # Seed default workspace if empty
        cursor = await db.execute("SELECT COUNT(*) as count FROM workspaces")
        row = await cursor.fetchone()
        if row and row["count"] == 0:
            default_ws_id = "ws_default"
            await db.execute(
                "INSERT INTO workspaces (id, name, expanded, created_at) VALUES (?, ?, ?, ?)",
                (default_ws_id, "My Workspace", 1, time.time()),
            )
            await db.commit()


async def get_workspace(ws_id: str) -> Optional[Dict[str, Any]]:
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM workspaces WHERE id = ?", (ws_id,))
        row = await cursor.fetchone()
        if row:
            res = dict(row)
            res["expanded"] = bool(res["expanded"])
            return res
        return None


def _doc_row_to_doc(row) -> Dict[str, Any]:
    doc = dict(row)
    doc["bookmarked"] = bool(doc["bookmarked"])
    doc["has_file"] = bool(doc.get("file_path"))
    return doc


async def get_all_workspaces() -> List[Dict[str, Any]]:
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM workspaces ORDER BY created_at ASC")
        workspaces = [dict(row) for row in await cursor.fetchall()]
        ws_ids = [ws["id"] for ws in workspaces]
        docs_by_ws: Dict[str, list] = {ws_id: [] for ws_id in ws_ids}
        if ws_ids:
            # Single query for all docs (was: one query per workspace).
            placeholders = ",".join("?" for _ in ws_ids)
            doc_cursor = await db.execute(
                f"SELECT * FROM documents WHERE workspace_id IN ({placeholders}) ORDER BY added_at ASC",
                ws_ids,
            )
            for d in await doc_cursor.fetchall():
                doc = _doc_row_to_doc(d)
                docs_by_ws.setdefault(doc["workspace_id"], []).append(doc)
        result = []
        for ws in workspaces:
            ws["expanded"] = bool(ws["expanded"])
            ws["docs"] = docs_by_ws.get(ws["id"], [])
            result.append(ws)
        return result


async def create_workspace(ws_id: str, name: str) -> Dict[str, Any]:
    now = time.time()
    async with get_db() as db:
        await db.execute(
            "INSERT INTO workspaces (id, name, expanded, created_at) VALUES (?, ?, ?, ?)",
            (ws_id, name, 1, now),
        )
        await db.commit()
    return {"id": ws_id, "name": name, "expanded": True, "created_at": now, "docs": []}


def _cleanup_files_sync(
    file_paths: List[str],
    doc_ids: List[str],
    ws_assets_dir: Optional[Path] = None,
) -> None:
    """Remove deleted documents' files, compiled LaTeX artifacts, and workspace assets."""
    for fp in file_paths:
        if fp and os.path.exists(fp):
            try:
                os.remove(fp)
            except OSError:
                pass

    builds_root = settings.latex_builds_dir
    if doc_ids and builds_root.is_dir():
        for doc_id in doc_ids:
            for artifact in builds_root.glob(f"*/{doc_id}.*"):
                try:
                    if artifact.is_file():
                        artifact.unlink(missing_ok=True)
                    parent = artifact.parent
                    if parent != builds_root and parent.is_dir() and not any(parent.iterdir()):
                        parent.rmdir()
                except OSError:
                    pass

    if ws_assets_dir and ws_assets_dir.exists():
        shutil.rmtree(ws_assets_dir, ignore_errors=True)
        try:
            ws_parent = ws_assets_dir.parent
            if ws_parent.is_dir() and not any(ws_parent.iterdir()):
                ws_parent.rmdir()
        except OSError:
            pass


async def update_workspace(ws_id: str, name: Optional[str] = None, expanded: Optional[bool] = None) -> Optional[Dict[str, Any]]:
    async with get_db() as db:
        updates = []
        params = []
        if name is not None:
            updates.append("name = ?")
            params.append(name)
        if expanded is not None:
            updates.append("expanded = ?")
            params.append(1 if expanded else 0)
        if updates:
            params.append(ws_id)
            await db.execute(f"UPDATE workspaces SET {', '.join(updates)} WHERE id = ?", params)
            await db.commit()

        cursor = await db.execute("SELECT * FROM workspaces WHERE id = ?", (ws_id,))
        row = await cursor.fetchone()
        if not row:
            return None
        res = dict(row)
        res["expanded"] = bool(res["expanded"])
        doc_cursor = await db.execute(
            "SELECT * FROM documents WHERE workspace_id = ? ORDER BY added_at ASC",
            (ws_id,),
        )
        res["docs"] = [_doc_row_to_doc(d) for d in await doc_cursor.fetchall()]
        return res


async def delete_workspace(ws_id: str) -> bool:
    file_paths: List[str] = []
    doc_ids: List[str] = []
    async with get_db() as db:
        cursor = await db.execute("SELECT id, file_path FROM documents WHERE workspace_id = ?", (ws_id,))
        rows = await cursor.fetchall()
        for r in rows:
            doc_ids.append(r["id"])
            if r["file_path"]:
                file_paths.append(r["file_path"])
        cursor = await db.execute("DELETE FROM workspaces WHERE id = ?", (ws_id,))
        await db.commit()
        deleted = (cursor.rowcount or 0) > 0
    if deleted:
        await asyncio.to_thread(
            _cleanup_files_sync,
            file_paths,
            doc_ids,
            settings.workspace_assets_dir(ws_id),
        )
    return deleted


def _starter_note(title: str, doc_type: str = "pdf") -> str:
    if doc_type == "latex":
        return (
            "\\documentclass{article}\n\\begin{document}\n\n"
            f"\\title{{{title}}}\n\\maketitle\n\n"
            "Welcome to your new LaTeX document!\n\n\\end{document}"
        )
    return STARTER_NOTE_TEMPLATE.replace("this document", title)


async def create_document(
    doc_id: str,
    workspace_id: str,
    name: str,
    note_title: Optional[str] = None,
    tag: str = "General",
    file_path: Optional[str] = None,
    page_count: int = 1,
    extracted_text: str = "",
    doc_type: str = "pdf",
) -> Dict[str, Any]:
    now = time.time()
    title = note_title or os.path.splitext(name)[0]
    starter_note = _starter_note(title, doc_type)

    async with get_db() as db:
        await db.execute(
            """
            INSERT INTO documents (id, workspace_id, name, note_title, tag, bookmarked, added_at, file_path, page_count, extracted_text, doc_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (doc_id, workspace_id, name, title, tag, 0, now, file_path, page_count, extracted_text, doc_type),
        )
        await db.execute(
            """
            INSERT INTO notes (document_id, content, updated_at)
            VALUES (?, ?, ?)
            """,
            (doc_id, starter_note, now),
        )
        await db.commit()

    return {
        "id": doc_id,
        "workspace_id": workspace_id,
        "name": name,
        "note_title": title,
        "tag": tag,
        "bookmarked": False,
        "added_at": now,
        "has_file": bool(file_path),
        "page_count": page_count,
        "doc_type": doc_type,
    }


async def get_document(doc_id: str) -> Optional[Dict[str, Any]]:
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM documents WHERE id = ?", (doc_id,))
        row = await cursor.fetchone()
        return _doc_row_to_doc(row) if row else None


async def get_workspace_documents(workspace_id: str) -> List[Dict[str, Any]]:
    """PDF/LaTeX docs in a workspace, oldest-first — full rows for chat context."""
    async with get_db() as db:
        cursor = await db.execute(
            """SELECT * FROM documents
               WHERE workspace_id = ?
                 AND (doc_type IS NULL OR doc_type IN ('pdf', 'latex'))
               ORDER BY added_at ASC""",
            (workspace_id,),
        )
        return [_doc_row_to_doc(r) for r in await cursor.fetchall()]


async def update_document(
    doc_id: str,
    note_title: Optional[str] = None,
    tag: Optional[str] = None,
    bookmarked: Optional[bool] = None,
) -> Optional[Dict[str, Any]]:
    async with get_db() as db:
        updates = []
        params = []
        if note_title is not None:
            updates.append("note_title = ?")
            params.append(note_title)
        if tag is not None:
            updates.append("tag = ?")
            params.append(tag)
        if bookmarked is not None:
            updates.append("bookmarked = ?")
            params.append(1 if bookmarked else 0)
        if updates:
            params.append(doc_id)
            await db.execute(f"UPDATE documents SET {', '.join(updates)} WHERE id = ?", params)
            await db.commit()
        # Single connection: re-read on the same handle (was: get_document
        # opened a second connection while the first was still checked out).
        cursor = await db.execute("SELECT * FROM documents WHERE id = ?", (doc_id,))
        row = await cursor.fetchone()
        return _doc_row_to_doc(row) if row else None


async def delete_document(doc_id: str) -> bool:
    file_paths: List[str] = []
    async with get_db() as db:
        cursor = await db.execute("SELECT file_path FROM documents WHERE id = ?", (doc_id,))
        row = await cursor.fetchone()
        if row and row["file_path"]:
            file_paths.append(row["file_path"])
        cursor = await db.execute("DELETE FROM documents WHERE id = ?", (doc_id,))
        await db.commit()
        deleted = (cursor.rowcount or 0) > 0
    if deleted:
        await asyncio.to_thread(_cleanup_files_sync, file_paths, [doc_id], None)
    return deleted


async def get_note(doc_id: str) -> Dict[str, Any]:
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM notes WHERE document_id = ?", (doc_id,))
        row = await cursor.fetchone()
        if row:
            return dict(row)
        # Same connection for the title lookup (was: get_document() opened
        # a nested second connection to the same SQLite file).
        doc_cursor = await db.execute(
            "SELECT note_title, doc_type FROM documents WHERE id = ?", (doc_id,)
        )
        doc_row = await doc_cursor.fetchone()
        title = doc_row["note_title"] if doc_row and doc_row["note_title"] else "document"
        doc_type = doc_row["doc_type"] if doc_row and doc_row["doc_type"] else "pdf"
        content = _starter_note(title, doc_type)
        now = time.time()
        await db.execute(
            "INSERT OR REPLACE INTO notes (document_id, content, updated_at) VALUES (?, ?, ?)",
            (doc_id, content, now),
        )
        await db.commit()
        return {"document_id": doc_id, "content": content, "updated_at": now}


async def save_note(doc_id: str, content: str) -> Dict[str, Any]:
    now = time.time()
    async with get_db() as db:
        await db.execute(
            "INSERT OR REPLACE INTO notes (document_id, content, updated_at) VALUES (?, ?, ?)",
            (doc_id, content, now),
        )
        await db.commit()
    return {"document_id": doc_id, "content": content, "updated_at": now}


async def search_all(query: str) -> List[Dict[str, Any]]:
    norm = query.strip().lower()
    if not norm:
        return []
    escaped = norm.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    q = f"%{escaped}%"
    results = []
    async with get_db() as db:
        cursor = await db.execute("""
            SELECT d.id as doc_id, d.name as doc_name, d.note_title, d.tag, d.workspace_id,
                   w.name as ws_name, n.content as note_content
            FROM documents d
            JOIN workspaces w ON d.workspace_id = w.id
            LEFT JOIN notes n ON d.id = n.document_id
            WHERE LOWER(d.name) LIKE ? ESCAPE '\\'
               OR LOWER(d.note_title) LIKE ? ESCAPE '\\'
               OR LOWER(d.tag) LIKE ? ESCAPE '\\'
               OR LOWER(n.content) LIKE ? ESCAPE '\\'
        """, (q, q, q, q))
        rows = await cursor.fetchall()
        for r in rows:
            match_type = "name"
            snippet = None
            if norm in (r["note_title"] or "").lower():
                match_type = "title"
            elif norm in (r["tag"] or "").lower():
                match_type = "tag"
            elif r["note_content"] and norm in r["note_content"].lower():
                match_type = "note"
                idx = r["note_content"].lower().find(norm)
                start = max(0, idx - 30)
                end = min(len(r["note_content"]), idx + len(norm) + 30)
                snippet = "..." + r["note_content"][start:end].replace("\n", " ") + "..."

            results.append({
                "document_id": r["doc_id"],
                "workspace_id": r["workspace_id"],
                "workspace_name": r["ws_name"],
                "document_name": r["doc_name"],
                "note_title": r["note_title"] or r["doc_name"],
                "tag": r["tag"],
                "snippet": snippet,
                "match_type": match_type,
            })
    return results


# Chat Operations — chats are global sessions, independent of documents.
# A chat may record an origin document (where it was started) and each
# message may record the context document used, but chats outlive docs:
# missing documents are skipped, never 404.
async def _ensure_chat_schema(db) -> None:
    cursor = await db.execute("PRAGMA table_info(chat_messages)")
    info = {r["name"]: r for r in await cursor.fetchall()}
    # Legacy schema forces every message onto a real document
    # (document_id NOT NULL + FK). Global chats need doc-less rows, so
    # rebuild the table once: data-preserving copy without those constraints.
    # (No FK on document_id anymore — chats deliberately outlive documents.)
    if "chat_id" not in info or info["document_id"]["notnull"]:
        has_chat_id = "chat_id" in info
        has_cited_pages = "cited_pages" in info
        await db.execute("""
            CREATE TABLE chat_messages_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id TEXT,
                document_id TEXT,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                created_at REAL NOT NULL,
                cited_pages TEXT DEFAULT '[]'
            );
        """)
        select_chat = "chat_id" if has_chat_id else "NULL AS chat_id"
        select_cited = "cited_pages" if has_cited_pages else "'[]' AS cited_pages"
        await db.execute(f"""
            INSERT INTO chat_messages_new (id, chat_id, document_id, role, content, created_at, cited_pages)
            SELECT id, {select_chat}, document_id, role, content, created_at, {select_cited} FROM chat_messages
        """)
        await db.execute("DROP TABLE chat_messages")
        await db.execute("ALTER TABLE chat_messages_new RENAME TO chat_messages")
    elif "cited_pages" not in info:
        await db.execute("ALTER TABLE chat_messages ADD COLUMN cited_pages TEXT DEFAULT '[]'")

    await db.execute(
        "CREATE INDEX IF NOT EXISTS idx_chat_messages_chat ON chat_messages(chat_id, created_at)"
    )

    # One-time migration: legacy per-document rows (chat_id NULL) become one
    # chat per document, titled from the document.
    cursor = await db.execute(
        "SELECT DISTINCT document_id FROM chat_messages WHERE chat_id IS NULL"
    )
    legacy_docs = [r["document_id"] for r in await cursor.fetchall()]
    for doc_id in legacy_docs:
        if doc_id is not None:
            dcur = await db.execute(
                "SELECT note_title, name FROM documents WHERE id = ?", (doc_id,)
            )
            drow = await dcur.fetchone()
        else:
            drow = None
        if drow:
            title = drow["note_title"] or os.path.splitext(drow["name"] or "")[0] or "Imported chat"
        else:
            title = "Imported chat"
        chat_id = f"chat_{uuid.uuid4().hex[:10]}"
        now = time.time()
        await db.execute(
            "INSERT INTO chats (id, title, document_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (chat_id, title, doc_id, now, now),
        )
        if doc_id is None:
            await db.execute(
                "UPDATE chat_messages SET chat_id = ? WHERE chat_id IS NULL AND document_id IS NULL",
                (chat_id,),
            )
        else:
            await db.execute(
                "UPDATE chat_messages SET chat_id = ? WHERE chat_id IS NULL AND document_id = ?",
                (chat_id, doc_id),
            )


async def list_chats() -> List[Dict[str, Any]]:
    async with get_db() as db:
        cursor = await db.execute("""
            SELECT c.id, c.title, c.document_id, c.created_at, c.updated_at,
                   COALESCE(d.note_title, d.name) AS origin_title,
                   (SELECT COUNT(*) FROM chat_messages m WHERE m.chat_id = c.id) AS message_count,
                   (SELECT m2.content FROM chat_messages m2
                     WHERE m2.chat_id = c.id ORDER BY m2.created_at DESC LIMIT 1) AS last_preview
            FROM chats c LEFT JOIN documents d ON d.id = c.document_id
            ORDER BY c.updated_at DESC
        """)
        return [dict(r) for r in await cursor.fetchall()]


async def create_chat(title: Optional[str], document_id: Optional[str]) -> Dict[str, Any]:
    now = time.time()
    chat_id = f"chat_{uuid.uuid4().hex[:10]}"
    clean_title = (title or "").strip() or "New chat"
    origin_title: Optional[str] = None
    async with get_db() as db:
        if document_id:
            cur = await db.execute(
                "SELECT id, COALESCE(note_title, name) AS origin_title FROM documents WHERE id = ?",
                (document_id,),
            )
            doc_row = await cur.fetchone()
            if doc_row:
                origin_title = doc_row["origin_title"]
            else:
                document_id = None
        await db.execute(
            "INSERT INTO chats (id, title, document_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (chat_id, clean_title, document_id, now, now),
        )
        await db.commit()
    return {
        "id": chat_id,
        "title": clean_title,
        "document_id": document_id,
        "origin_title": origin_title,
        "message_count": 0,
        "last_preview": None,
        "created_at": now,
        "updated_at": now,
    }


async def get_chat(chat_id: str) -> Optional[Dict[str, Any]]:
    async with get_db() as db:
        cursor = await db.execute("SELECT * FROM chats WHERE id = ?", (chat_id,))
        row = await cursor.fetchone()
        return dict(row) if row else None


async def update_chat_title(chat_id: str, title: str) -> None:
    async with get_db() as db:
        await db.execute(
            "UPDATE chats SET title = ?, updated_at = ? WHERE id = ?",
            (title, time.time(), chat_id),
        )
        await db.commit()


async def delete_chat(chat_id: str) -> bool:
    async with get_db() as db:
        await db.execute("DELETE FROM chat_messages WHERE chat_id = ?", (chat_id,))
        cursor = await db.execute("DELETE FROM chats WHERE id = ?", (chat_id,))
        await db.commit()
        return (cursor.rowcount or 0) > 0


async def get_chat_messages(chat_id: str, limit: int = 200) -> List[Dict[str, Any]]:
    """Most recent `limit` messages, returned oldest-first (chronological).

    Previous version used ORDER BY created_at ASC LIMIT N, which returned
    the OLDEST N — long chats lost all recent context. DESC + reverse
    keeps the tail, which is what both the history view and the LLM need.
    """
    limit = max(1, min(limit, 500))
    async with get_db() as db:
        cursor = await db.execute(
            "SELECT * FROM chat_messages WHERE chat_id = ? ORDER BY created_at DESC, id DESC LIMIT ?",
            (chat_id, limit),
        )
        rows = [_chat_msg_row_to_msg(r) for r in await cursor.fetchall()]
        rows.reverse()
        return rows


def _decode_cited_pages(raw: Any) -> List[int]:
    """Parse the `cited_pages` JSON column into a sorted unique int list."""
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return []
    if not isinstance(parsed, list):
        return []
    return dedupe_pages(parsed)


def _chat_msg_row_to_msg(row) -> Dict[str, Any]:
    msg = dict(row)
    msg["cited_pages"] = _decode_cited_pages(msg.pop("cited_pages", None))
    return msg


async def add_chat_message(
    chat_id: str,
    document_id: Optional[str],
    role: str,
    content: str,
    cited_pages: Optional[List[int]] = None,
) -> Dict[str, Any]:
    now = time.time()
    async with get_db() as db:
        cursor = await db.execute(
            "INSERT INTO chat_messages (chat_id, document_id, role, content, created_at, cited_pages) "
            "VALUES (?, ?, ?, ?, ?, ?) RETURNING *",
            (
                chat_id,
                document_id,
                role,
                content,
                now,
                json.dumps(dedupe_pages(cited_pages)),
            ),
        )
        row = await cursor.fetchone()
        if row is None:
            raise RuntimeError("Failed to persist chat message")
        await db.execute(
            "UPDATE chats SET updated_at = ? WHERE id = ?", (now, chat_id)
        )
        await db.commit()
        return _chat_msg_row_to_msg(row)


async def get_all_settings() -> Dict[str, str]:
    async with get_db() as db:
        cursor = await db.execute("SELECT key, value FROM app_settings")
        rows = await cursor.fetchall()
        return {r["key"]: r["value"] for r in rows}


async def set_settings(entries: Dict[str, Any]) -> None:
    now = time.time()
    async with get_db() as db:
        for k, v in entries.items():
            if v is not None:
                await db.execute(
                    """
                    INSERT INTO app_settings (key, value, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    """,
                    (k, str(v), now),
                )
        await db.commit()

def dedupe_pages(pages: Optional[Iterable[Any]]) -> List[int]:
    """Coerce an iterable of page numbers to a sorted unique int list."""
    out = set()
    for p in pages or ():
        try:
            out.add(int(p))
        except (TypeError, ValueError):
            continue
    return sorted(out)


async def store_chunks(document_id: str, chunks: List[Dict[str, Any]]) -> None:
    async with get_db() as db:
        await db.execute("DELETE FROM document_chunks WHERE document_id = ?", (document_id,))
        if chunks:
            await db.executemany(
                "INSERT INTO document_chunks (document_id, page, section, text_content) VALUES (?, ?, ?, ?)",
                [
                    (document_id, chunk.get("page", 1), chunk.get("section"), chunk.get("text", ""))
                    for chunk in chunks
                ],
            )
        await db.execute(
            "UPDATE documents SET chunks_indexed = 1 WHERE id = ?",
            (document_id,),
        )
        await db.commit()


_CHAT_STOPWORDS = frozenset(
    "a an the and or but if then else when what which who how why "
    "is are was were be been being do does did have has had "
    "of in on for to with as by at from into "
    "this that these those it its s they them their he she we you i me my "
    "main explain summarize summary describe tell give show list "
    # Generic verbs with no discriminative power in a paper. Dropping them
    # keeps FTS queries anchored on real domain terms.
    "using use used based paper papers approach method".split()
)

async def get_unindexed_pdf_docs() -> List[Dict[str, Any]]:
    """PDFs that have a file on disk but have not yet been indexed — the reindex worklist."""
    async with get_db() as db:
        cursor = await db.execute("""
            SELECT d.id, d.file_path FROM documents d
            WHERE (d.doc_type IS NULL OR d.doc_type = 'pdf')
              AND d.file_path IS NOT NULL
              AND COALESCE(d.chunks_indexed, 0) = 0
              AND NOT EXISTS (
                SELECT 1 FROM document_chunks c WHERE c.document_id = d.id
              )
        """)
        return [dict(r) for r in await cursor.fetchall()]


async def search_chunks(document_ids: List[str], query: str, limit: int = 10) -> List[Dict[str, Any]]:
    if not document_ids:
        return []

    # Strip everything except alphanumeric (incl. unicode letters/digits), keep
    # spaces. The previous `[^a-zA-Z0-9\s]` class silently deleted accented and
    # non-Latin characters, degrading queries in other languages to nothing.
    words = [w for w in re.sub(r'[^\w\s]', ' ', query or '', flags=re.UNICODE).split() if w]
    keywords = [w for w in words if w.lower() not in _CHAT_STOPWORDS]
    terms = keywords or words
    if not terms:
        return []

    placeholders = ",".join("?" for _ in document_ids)

    async def _run(match: str) -> List[Dict[str, Any]]:
        async with get_db() as db:
            cursor = await db.execute(f"""
                SELECT document_id, page, section, text_content, bm25(document_chunks_fts) as rank
                FROM document_chunks_fts
                WHERE document_chunks_fts MATCH ? AND document_id IN ({placeholders})
                ORDER BY rank
                LIMIT ?
            """, (match, *document_ids, limit))
            rows = await cursor.fetchall()
            return [dict(r) for r in rows]

    # FTS5 treats barewords as column filters for some tokens, and a term can
    # be a syntax error in a MATCH expression. Wrap each term in double quotes
    # so any word is a safe phrase literal.
    quoted = [f'"{t}"' for t in terms]

    # Prefer conjunctive match; fall back to disjunctive for short queries.
    try:
        if len(quoted) > 1:
            hits = await _run(" AND ".join(quoted))
            if hits:
                return hits
        return await _run(" OR ".join(quoted))
    except aiosqlite.OperationalError:
        # Malformed MATCH (e.g. a query FTS5 cannot parse) must not 500 chat.
        logger.warning("Chunk search failed for %d terms; dropping to empty", len(terms))
        return []

