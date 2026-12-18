"""Where the data lives: one SQLite file and the photo folder on this server
(Firebase was dropped on 28.09.2026; the Firestore mode was removed on 18.12.2026)."""

import logging

from crm.config import Settings
from crm.storage import Database
from crm.storage.blobs import BlobStorage, LocalBlobStorage

logger = logging.getLogger(__name__)


def create_database(settings: Settings) -> Database:
    from crm.storage.sqlite import SqliteDatabase

    logger.info("SQLite database: %s", settings.database_path)
    return SqliteDatabase(settings.database_path)


def open_read_only(settings: Settings) -> Database:
    """For tools (doctor) that run next to the server without taking its lock."""
    from crm.storage.sqlite import SqliteDatabase

    return SqliteDatabase(settings.database_path, read_only=True)


def create_blob_storage(settings: Settings) -> BlobStorage:
    return LocalBlobStorage(settings.media_dir)
