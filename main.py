"""Rsrch Studio — Universal Application Launcher.

Cross-platform entry point. Run with:
    python main.py
or:
    uv run main.py
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
BACKEND_DIR = ROOT_DIR / "backend"


def _wait_for_server(health_url: str, timeout: float = 15.0, interval: float = 0.2) -> bool:
    """Poll the backend health endpoint until it responds or timeout expires."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(health_url, timeout=1.0) as resp:
                if 200 <= resp.status < 500:
                    return True
        except (urllib.error.URLError, OSError):
            pass
        time.sleep(interval)
    return False


def _find_windows_browser() -> str | None:
    """Locate Edge or Chrome via PATH or standard Windows install directories."""
    for name in ("msedge", "chrome"):
        found = shutil.which(name)
        if found:
            return found

    env_roots = [
        os.environ.get("PROGRAMFILES", r"C:\Program Files"),
        os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)"),
        os.environ.get("LOCALAPPDATA", ""),
    ]
    relative_candidates = (
        Path("Microsoft") / "Edge" / "Application" / "msedge.exe",
        Path("Google") / "Chrome" / "Application" / "chrome.exe",
    )
    for root in env_roots:
        if not root:
            continue
        for rel in relative_candidates:
            candidate = Path(root) / rel
            if candidate.is_file():
                return str(candidate)
    return None


def _mac_app_exists(app_name: str) -> bool:
    """Check whether a macOS .app bundle is installed before launching it."""
    for base in (Path("/Applications"), Path.home() / "Applications"):
        if (base / f"{app_name}.app").exists():
            return True
    try:
        res = subprocess.run(
            ["open", "-Ra", app_name],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
        )
        return res.returncode == 0
    except OSError:
        return False


def _launch_browser(host: str = "127.0.0.1", port: int = 8000) -> None:
    """Wait for the server health check, then open an app window or default browser."""
    url = f"http://{host}:{port}"
    _wait_for_server(f"{url}/api/health")

    # 1. Try native desktop-style app mode (frameless window without browser tabs)
    if sys.platform == "win32":
        exe = _find_windows_browser()
        if exe:
            try:
                subprocess.Popen(
                    [exe, f"--app={url}"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except OSError:
                pass
    elif sys.platform == "darwin":
        for app in ("Google Chrome", "Brave Browser", "Microsoft Edge"):
            if not _mac_app_exists(app):
                continue
            try:
                subprocess.Popen(
                    ["open", "-na", app, "--args", f"--app={url}"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except OSError:
                pass
    elif sys.platform.startswith("linux"):
        for exe in (
            "google-chrome",
            "chromium-browser",
            "chromium",
            "brave-browser",
            "microsoft-edge",
        ):
            found = shutil.which(exe)
            if not found:
                continue
            try:
                subprocess.Popen(
                    [found, f"--app={url}"],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return
            except OSError:
                pass

    # 2. Fallback to standard default browser
    webbrowser.open(url)


def main() -> None:
    # Ensure backend directory is in Python module search path
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))

    # Initialize backend/.env from template if missing
    env_file = BACKEND_DIR / ".env"
    env_example = BACKEND_DIR / ".env.example"
    if not env_file.exists() and env_example.exists():
        try:
            env_file.write_text(env_example.read_text(encoding="utf-8"), encoding="utf-8")
        except OSError:
            pass

    # Verify core dependencies
    try:
        import uvicorn
        import fastapi  # noqa: F401
    except ImportError:
        print("[Rsrch Error] Missing required dependencies.")
        print("Please install dependencies with:")
        print("    pip install -r requirements.txt")
        print("or with uv:")
        print("    uv sync")
        sys.exit(1)

    host = os.environ.get("RSRCH_HOST", "127.0.0.1")
    try:
        port = int(os.environ.get("RSRCH_PORT", "8000"))
    except ValueError:
        port = 8000

    print("===================================================")
    print("             Rsrch Studio")
    print("===================================================")
    print(f"[Rsrch] Starting server on http://{host}:{port}...")
    print("[Rsrch] Opening browser window...")

    # Launch browser in a background daemon thread once /api/health responds
    threading.Thread(target=_launch_browser, args=(host, port), daemon=True).start()

    # Change working directory to backend so relative SQLite / configs resolve correctly
    os.chdir(BACKEND_DIR)
    uvicorn.run("server:app", host=host, port=port, reload=False)


if __name__ == "__main__":
    main()
