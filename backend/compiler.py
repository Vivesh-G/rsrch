import os
import asyncio
import hashlib
import shutil
import uuid as _uuid
from pathlib import Path
from pydantic import BaseModel
from diagnostics import parse_diagnostics, Diagnostic
import time

from config import settings


class BuildResult(BaseModel):
    build_id: str
    cached: bool
    status: str
    duration_ms: int
    diagnostics: list[Diagnostic]

# Global semaphore for compilation to throttle CPU usage
compile_semaphore = asyncio.Semaphore(settings.compile_concurrency)


def _assets_fingerprint(assets_dir: Path | None) -> str:
    if not assets_dir or not assets_dir.is_dir():
        return ""
    hasher = hashlib.sha256()
    try:
        files = sorted(
            (p for p in assets_dir.rglob("*") if p.is_file()),
            key=lambda p: p.relative_to(assets_dir).as_posix(),
        )
        for p in files:
            try:
                st = p.stat()
                rel = p.relative_to(assets_dir).as_posix()
                hasher.update(f"{rel}:{st.st_size}:{st.st_mtime_ns}\n".encode("utf-8"))
            except OSError:
                continue
    except OSError:
        return ""
    return hasher.hexdigest()


def get_build_key(
    source_content: str,
    entrypoint: str,
    assets_dir: Path | None = None,
) -> str:
    hasher = hashlib.sha256()
    hasher.update(entrypoint.encode("utf-8"))
    hasher.update(source_content.encode("utf-8"))
    fp = _assets_fingerprint(assets_dir)
    if fp:
        hasher.update(b"\x00assets:")
        hasher.update(fp.encode("ascii"))
    return hasher.hexdigest()


def get_build_artifact(
    doc_id: str,
    suffix: str,
    source_content: str = "",
    workspace_id: str | None = None,
    exact_only: bool = False,
) -> Path | None:
    """Resolve a compiled artifact (`suffix` like '.pdf' or '.synctex.gz') from cache, falling back to latest."""
    root = settings.latex_builds_dir
    if not root.is_dir():
        return None
    filename = f"{doc_id}{suffix}"
    if source_content:
        assets_dir = settings.workspace_assets_dir(workspace_id) if workspace_id else None
        exact = root / get_build_key(source_content, f"{doc_id}.tex", assets_dir=assets_dir) / filename
        if exact.is_file():
            return exact
        if exact_only:
            return None
    if exact_only:
        return None
    matches = [p for p in root.glob(f"*/{filename}") if p.is_file()]
    return max(matches, key=lambda p: p.stat().st_mtime) if matches else None


def _touch(path: Path, pdf_path: Path | None = None) -> None:
    """Mark a cache hit as recently used so LRU keeps hot builds."""
    for target in (path, pdf_path):
        if target is None:
            continue
        try:
            if target.exists():
                os.utime(target, None)
        except OSError:
            pass


def _measure_dir_size(d: Path) -> int:
    try:
        return sum(f.stat().st_size for f in d.rglob("*") if f.is_file())
    except OSError:
        return 0


def _rmtree_tracked(d: Path, stats: dict) -> None:
    size = _measure_dir_size(d)
    shutil.rmtree(d, ignore_errors=True)
    stats["deleted_dirs"] += 1
    stats["freed_bytes"] += size


def _prune_doc_builds(root: Path, keep_doc_id: str, keep_key: str | None, stats: dict) -> None:
    max_per_doc = settings.latex_max_builds_per_doc
    pdfs = sorted(
        root.glob(f"*/{keep_doc_id}.pdf"),
        key=lambda p: p.stat().st_mtime if p.exists() else 0,
        reverse=True,
    )
    keep_dirs = {p.parent for p in pdfs[:max_per_doc]}
    if keep_key:
        keep_dirs.add(root / keep_key)
    for pdf in pdfs[max_per_doc:]:
        if pdf.parent not in keep_dirs and pdf.parent != root:
            _rmtree_tracked(pdf.parent, stats)


def _prune_global_builds(root: Path, stats: dict, keep_key: str | None = None) -> None:
    keep_dir = (root / keep_key) if keep_key else None
    all_dirs = sorted(
        [d for d in root.iterdir() if d.is_dir() and not d.name.startswith(".tmp_")],
        key=lambda d: d.stat().st_mtime if d.exists() else 0,
    )
    evictable = [d for d in all_dirs if d != keep_dir]
    total_count = len(all_dirs)
    while total_count > settings.latex_max_total_builds and evictable:
        victim = evictable.pop(0)
        _rmtree_tracked(victim, stats)
        total_count -= 1

    max_bytes = settings.latex_max_total_bytes
    if max_bytes > 0:
        remaining = [d for d in all_dirs if d.exists()]
        total = sum(_measure_dir_size(d) for d in remaining)
        for d in remaining:
            if total <= max_bytes:
                break
            if d == keep_dir or not d.exists():
                continue
            total -= _measure_dir_size(d)
            _rmtree_tracked(d, stats)


def _prune_builds(keep_doc_id: str | None = None, keep_key: str | None = None) -> dict:
    """Evict old builds; never raises. Returns stats for logging."""
    stats = {"deleted_dirs": 0, "freed_bytes": 0}
    try:
        root = settings.latex_builds_dir
        if not root.is_dir():
            return stats
        if keep_doc_id:
            _prune_doc_builds(root, keep_doc_id, keep_key, stats)
        _prune_global_builds(root, stats, keep_key=keep_key)
    except OSError:
        pass
    return stats


def _prune_temp_orphans(max_age_s: float = 3600) -> None:
    """Remove abandoned per-attempt temp dirs older than max_age_s."""
    try:
        tmp_root = settings.latex_temp_dir
        if not tmp_root.is_dir():
            return
        now_wall = time.time()
        for d in tmp_root.iterdir():
            try:
                if not d.is_dir():
                    continue
                age = now_wall - d.stat().st_mtime
                if age > max_age_s:
                    shutil.rmtree(d, ignore_errors=True)
            except OSError:
                continue
    except OSError:
        pass


def prune_all_builds() -> dict:
    """Startup/manual full sweep: enforce per-doc cap for every doc."""
    stats = {"deleted_dirs": 0, "freed_bytes": 0}
    try:
        _prune_temp_orphans()
        root = settings.latex_builds_dir
        if not root.is_dir():
            return stats
        doc_ids = {p.name.rsplit(".", 1)[0] for p in root.glob("*/*.pdf")}
        for doc_id in doc_ids:
            _prune_doc_builds(root, doc_id, None, stats)
        _prune_global_builds(root, stats)
    except OSError:
        pass
    return stats


def _cached_result(
    builds_dir: Path, pdf_path: Path, log_path: Path, build_key: str, start_time: float
) -> BuildResult | None:
    if builds_dir.exists() and pdf_path.exists():
        _touch(builds_dir, pdf_path)
        diagnostics = []
        if log_path.exists():
            diagnostics = parse_diagnostics(
                "", log_path.read_text(encoding="utf-8", errors="replace")
            )
        return BuildResult(
            build_id=build_key,
            cached=True,
            status="success",
            duration_ms=int((time.monotonic() - start_time) * 1000),
            diagnostics=diagnostics,
        )
    return None


def _prepare_temp_dir(
    temp_dir: Path, entrypoint: str, source_content: str, assets_dir: Path | None
) -> None:
    temp_dir.mkdir(parents=True, exist_ok=True)
    # Copy workspace assets BEFORE writing entrypoint so an asset named
    # `{doc_id}.tex` cannot overwrite the document source.
    if assets_dir and assets_dir.exists():
        shutil.copytree(assets_dir, temp_dir, dirs_exist_ok=True)
    (temp_dir / entrypoint).write_text(source_content, encoding="utf-8")


def _publish_build_artifacts(
    temp_dir: Path,
    builds_dir: Path,
    entrypoint: str,
    doc_id: str,
    build_key: str,
) -> None:
    """Stage artifacts in a sibling temp dir and atomically publish into `builds_dir`."""
    builds_root = builds_dir.parent
    builds_root.mkdir(parents=True, exist_ok=True)
    staging_dir = builds_root / f".tmp_{build_key[:12]}_{_uuid.uuid4().hex[:8]}"
    staging_dir.mkdir(parents=True, exist_ok=True)
    try:
        stem = Path(entrypoint)
        for suffix in (".pdf", ".log", ".synctex.gz"):
            name = stem.with_suffix(suffix).name
            src = temp_dir / name
            if src.exists():
                shutil.copy2(src, staging_dir / name)

        if not builds_dir.exists():
            try:
                staging_dir.rename(builds_dir)
                staging_dir = None  # published
            except OSError:
                # Another concurrent compile published first; fall back to touching it.
                pass

        if builds_dir.exists():
            _touch(builds_dir, builds_dir / f"{doc_id}.pdf")
    finally:
        if staging_dir is not None and staging_dir.exists():
            shutil.rmtree(staging_dir, ignore_errors=True)

    _prune_builds(keep_doc_id=doc_id, keep_key=build_key)
    _prune_temp_orphans()


async def run_compile(doc_id: str, source_content: str, workspace_id: str | None = None) -> BuildResult:
    start_time = time.monotonic()

    entrypoint = f"{doc_id}.tex"
    assets_dir = settings.workspace_assets_dir(workspace_id) if workspace_id else None
    build_key = await asyncio.to_thread(get_build_key, source_content, entrypoint, assets_dir)

    temp_dir = settings.latex_temp_dir / f"{doc_id}_{build_key[:12]}_{_uuid.uuid4().hex[:8]}"
    builds_dir = settings.latex_builds_dir / build_key

    pdf_path = builds_dir / f"{doc_id}.pdf"
    log_path = builds_dir / f"{doc_id}.log"

    async with compile_semaphore:
        cached = await asyncio.to_thread(
            _cached_result, builds_dir, pdf_path, log_path, build_key, start_time
        )
        if cached:
            return cached

        tectonic_bin = shutil.which("tectonic")
        if not tectonic_bin:
            return BuildResult(
                build_id=build_key,
                cached=False,
                status="error",
                duration_ms=0,
                diagnostics=[Diagnostic(severity="error", message="Tectonic compiler not found. Please run 'uv pip install tecto' or 'pip install tecto' in your backend environment.")]
            )

        try:
            await asyncio.to_thread(
                _prepare_temp_dir, temp_dir, entrypoint, source_content, assets_dir
            )

            process = await asyncio.create_subprocess_exec(
                tectonic_bin, "--outdir", str(temp_dir), "--keep-logs", "--synctex", entrypoint,
                cwd=str(temp_dir),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE
            )

            try:
                _stdout, stderr = await asyncio.wait_for(
                    process.communicate(), timeout=settings.compile_timeout_s
                )
            except asyncio.TimeoutError:
                try:
                    process.kill()
                except OSError:
                    pass
                try:
                    await process.wait()
                except OSError:
                    pass
                return BuildResult(
                    build_id=build_key,
                    cached=False,
                    status="timeout",
                    duration_ms=int((time.monotonic() - start_time) * 1000),
                    diagnostics=[Diagnostic(severity="error", message="Compilation timed out.")]
                )

            temp_log = temp_dir / Path(entrypoint).with_suffix(".log").name
            log_content = ""
            if await asyncio.to_thread(temp_log.exists):
                log_content = await asyncio.to_thread(
                    temp_log.read_text, encoding="utf-8", errors="replace"
                )

            diagnostics = parse_diagnostics(stderr.decode(errors="replace"), log_content)
            status = "success" if process.returncode == 0 else "error"

            # If success, atomically publish artifacts to permanent cache
            if status == "success":
                await asyncio.to_thread(
                    _publish_build_artifacts, temp_dir, builds_dir, entrypoint, doc_id, build_key
                )

            return BuildResult(
                build_id=build_key,
                cached=False,
                status=status,
                duration_ms=int((time.monotonic() - start_time) * 1000),
                diagnostics=diagnostics
            )
        finally:
            await asyncio.to_thread(shutil.rmtree, temp_dir, True)
