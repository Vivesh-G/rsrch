import pymupdf
import re

# Target chunk size handed to `_split_at_paragraphs`. Also the hard ceiling:
# individual paragraphs longer than this are split on sentence boundaries.
MAX_CHUNK_CHARS = 1500
DEFAULT_CHUNK_OVERLAP = 200

_TITLE_MINOR_WORDS = frozenset({
    "a", "an", "and", "as", "at", "by", "for", "from", "in", "into",
    "of", "on", "or", "the", "to", "via", "vs", "with",
})


def _detect_section_title(text: str) -> str | None:
    """Heuristic to find section titles like '1. Introduction', '3.1 Methods', or 'Abstract'."""
    lines = text.strip().split('\n')
    for line in lines[:3]:
        line = line.strip()
        if not line or len(line) >= 100:
            continue
        # Reject lines that look like sentences ending in terminal punctuation.
        if line[-1] in ".?!;,":
            continue

        # 1. Numbered sections: "1. Introduction", "3.1 Methods", "2 Background"
        if re.match(r'^\d+(?:\.\d+)*\.?\s+[A-Z]', line):
            return line

        core = line.split(':')[0].strip()
        if not core:
            continue
        words = core.split()
        alpha_words = [re.sub(r'[^A-Za-z]', '', w) for w in words]
        alpha_words = [w for w in alpha_words if w]
        if not alpha_words:
            continue

        # 2. ALL-CAPS headings (e.g. "ABSTRACT", "RELATED WORK"), excluding short acronyms like "NLP".
        if line.isupper() and len(line) <= 80:
            if len(alpha_words) >= 2 or len(alpha_words[0]) >= 4:
                return line
            continue

        # 3. Short Title-Case headings (e.g. "Abstract", "Related Work", "Experimental Setup").
        if (
            len(core) <= 60
            and 1 <= len(words) <= 7
            and re.match(r'^[A-Z][a-zA-Z0-9\s\-,\(\)]+$', core)
            and any(len(w) >= 4 for w in alpha_words)
            and all(
                w[0].isupper() or w.lower() in _TITLE_MINOR_WORDS
                for w in alpha_words
            )
        ):
            return line
    return None


def _split_at_paragraphs(
    text: str,
    max_chunk_size: int = MAX_CHUNK_CHARS,
    overlap: int = DEFAULT_CHUNK_OVERLAP,
) -> list[str]:
    """Split text into chunks by paragraphs, strictly respecting `max_chunk_size`."""
    paragraphs = re.split(r'\n\s*\n', text)
    chunks: list[str] = []
    current_chunk: list[str] = []
    current_len = 0

    def _trailing_overlap(prev: str, budget: int) -> str:
        if budget <= 0 or not prev:
            return ""
        if len(prev) <= budget:
            return prev
        tail = prev[-budget:]
        sp = tail.find(' ')
        if 0 < sp < len(tail) - 1:
            tail = tail[sp + 1:]
        return tail.strip()

    def _append_segment(segment: str) -> None:
        nonlocal current_chunk, current_len
        seg_len = len(segment)
        if not current_chunk:
            current_chunk = [segment]
            current_len = seg_len
            return

        if current_len + 2 + seg_len > max_chunk_size:
            chunks.append('\n\n'.join(current_chunk))
            available = max_chunk_size - seg_len - 2
            budget = min(overlap, available) if overlap > 0 and available > 0 else 0
            overlap_text = _trailing_overlap(current_chunk[-1], budget)
            if overlap_text:
                current_chunk = [overlap_text, segment]
                current_len = len(overlap_text) + 2 + seg_len
            else:
                current_chunk = [segment]
                current_len = seg_len
        else:
            current_chunk.append(segment)
            current_len += 2 + seg_len

    for para in paragraphs:
        para = para.strip()
        if not para:
            continue

        while len(para) > max_chunk_size:
            split_at = max(
                para.rfind('. ', 0, max_chunk_size),
                para.rfind('\n', 0, max_chunk_size),
            )
            if split_at > 0:
                cut = split_at + 1
            else:
                cut = max_chunk_size
            head, para = para[:cut].strip(), para[cut:].strip()
            if head:
                _append_segment(head)
            if not para:
                break
        if not para:
            continue

        _append_segment(para)

    if current_chunk:
        chunks.append('\n\n'.join(current_chunk))

    return chunks

def extract_pdf_pages(file_path: str) -> tuple[list[str], int]:
    """Read a PDF once into `(page_texts, page_count)` cleanly closing the handle."""
    doc = pymupdf.open(file_path)
    try:
        page_count = doc.page_count
        pages = [doc.load_page(i).get_text("text") or "" for i in range(page_count)]
        return pages, page_count
    finally:
        # Release the OS file handle even if a page fails to parse.
        doc.close()


def chunk_pages(page_texts: list[str]) -> list[dict]:
    """Split extracted per-page texts into page-aware text chunks."""
    chunks = []
    current_section = None

    for page_num, text in enumerate(page_texts):
        if not text.strip():
            continue

        detected_section = _detect_section_title(text)
        if detected_section:
            current_section = detected_section

        for chunk in _split_at_paragraphs(text, max_chunk_size=MAX_CHUNK_CHARS):
            stripped = chunk.strip()
            if stripped:
                chunks.append({
                    "page": page_num + 1,
                    "text": stripped,
                    "section": current_section,
                })

    return chunks


def chunk_pdf(file_path: str) -> list[dict]:
    """
    Parse a PDF and split it into page-aware text chunks.
    Returns a list of dicts: {"page": int, "text": str, "section": str | None}
    """
    pages, _ = extract_pdf_pages(file_path)
    return chunk_pages(pages)
