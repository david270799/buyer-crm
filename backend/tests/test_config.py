"""Settings helpers."""


def test_http_client_logs_never_show_request_addresses():
    """Security audit (10.11.2026): httpx at INFO printed
    «POST https://api.telegram.org/bot<token>/sendPhoto» into the server log."""
    import logging

    from crm.config import apply_log_level

    apply_log_level("DEBUG")
    try:
        assert logging.getLogger("httpx").getEffectiveLevel() == logging.WARNING
        assert logging.getLogger("httpcore").getEffectiveLevel() == logging.WARNING
    finally:
        logging.getLogger().setLevel(logging.WARNING)


def test_only_sqlite_storage_is_left():
    """Firestore was removed (18.12.2026): an old «STORAGE=sqlite» line is fine,
    «firestore» is a clear error instead of a silent switch."""
    import pytest

    from crm.config import load_settings
    from crm.domain.errors import ConfigurationError

    base = {"BOT_TOKEN": "1:x"}
    assert load_settings(base).database_path.name == "crm.sqlite3"
    assert load_settings({**base, "STORAGE": "SQLite"}).database_path.name == "crm.sqlite3"
    with pytest.raises(ConfigurationError, match="Firestore"):
        load_settings({**base, "STORAGE": "firestore"})
