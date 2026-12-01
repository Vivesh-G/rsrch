"""Config tests: single-load frozen settings, env > .config precedence."""

import dataclasses
import importlib
from pathlib import Path

import pytest

import config


@pytest.fixture
def fresh_config(monkeypatch):
    """Reload config with extra env applied; restore defaults afterwards."""
    def _load(**env):
        for key, value in env.items():
            monkeypatch.setenv(key, value)
        return importlib.reload(config)

    yield _load
    importlib.reload(config)


def test_settings_is_frozen():
    with pytest.raises(dataclasses.FrozenInstanceError):
        config.settings.max_upload_bytes = 1


def test_env_overrides_dotconfig(fresh_config):
    reloaded = fresh_config(CHAT_HISTORY_LIMIT="99")
    assert reloaded.settings.chat_history_limit == 99


def test_dotconfig_value_used_when_no_env(fresh_config, monkeypatch):
    monkeypatch.delenv("CHAT_HISTORY_LIMIT", raising=False)
    monkeypatch.delenv("MAX_UPLOAD_MB", raising=False)
    reloaded = fresh_config()
    assert reloaded.settings.chat_history_limit == 20
    assert reloaded.settings.max_upload_bytes == 50 * 1024 * 1024


def test_invalid_env_falls_back_to_default(fresh_config):
    reloaded = fresh_config(MAX_UPLOAD_MB="not-a-number")
    assert reloaded.settings.max_upload_bytes == 50 * 1024 * 1024


def test_data_dir_override_and_assets_path(fresh_config):
    reloaded = fresh_config(RSRCH_DATA_DIR="/tmp/rsrch-custom-data")
    assert reloaded.settings.data_dir == Path("/tmp/rsrch-custom-data")
    assert str(reloaded.settings.db_path).endswith("rschr.db")
    assert reloaded.settings.workspace_assets_dir("ws_123") == (
        Path("/tmp/rsrch-custom-data") / "workspaces" / "ws_123" / "assets"
    )


def test_non_positive_int_falls_back_to_default(fresh_config):
    reloaded = fresh_config(MAX_UPLOAD_MB="0", CHAT_RATE_LIMIT="-5", PORT="0")
    assert reloaded.settings.max_upload_bytes == 50 * 1024 * 1024
    assert reloaded.settings.chat_rate_limit == 20
    assert reloaded.settings.port == 8000


def test_new_configurable_settings_and_default_model(fresh_config, monkeypatch):
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    reloaded = fresh_config(
        HOST="0.0.0.0",
        PORT="9001",
        COMPILE_CONCURRENCY="4",
        COMPILE_TIMEOUT_S="60",
        CHAT_MAX_DOCS="8",
        CHAT_MAX_WORKSPACES="3",
    )
    assert reloaded.settings.gemini_model == "gemini-3.5-flash-lite"
    assert reloaded.settings.host == "0.0.0.0"
    assert reloaded.settings.port == 9001
    assert reloaded.settings.compile_concurrency == 4
    assert reloaded.settings.compile_timeout_s == 60.0
    assert reloaded.settings.chat_max_docs == 8
    assert reloaded.CHAT_MAX_DOCS == 8
    assert reloaded.settings.chat_max_workspaces == 3
    assert reloaded.CHAT_MAX_WORKSPACES == 3
