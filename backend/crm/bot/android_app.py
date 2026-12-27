"""The Android app as a file from the bot (the owner, 28.12.2026).

The APK is part of the CRM (`crm/assets/BuyerCRM-<version>.apk`). /app sends it on
request; after an update of the CRM with a new version the bot sends it by itself,
once per admin. `settings/android_app` remembers who already has which version.
"""

import asyncio
import logging
from pathlib import Path

from aiogram import Bot
from aiogram.types import FSInputFile

from crm.storage import Database

logger = logging.getLogger(__name__)

ASSETS = Path(__file__).resolve().parent.parent / "assets"
PREFIX = "BuyerCRM-"
HOW_TO = (
    "Нажмите на файл → «Установить». Старое приложение не удаляйте: новое встанет поверх. "
    "Если телефон не даёт установить, разрешите установку из Telegram."
)


def find_apk(folder: Path = ASSETS) -> Path | None:
    files = list(folder.glob(f"{PREFIX}*.apk"))
    return files[0] if len(files) == 1 else None


class AndroidApp:
    def __init__(
        self,
        bot: Bot,
        admin_ids: frozenset[int],
        db: Database | None = None,
        apk: Path | None = None,
    ):
        self._bot = bot
        self._admin_ids = admin_ids
        self._db = db
        self._apk = apk or find_apk()

    @property
    def version(self) -> str | None:
        return self._apk.stem.removeprefix(PREFIX) if self._apk else None

    async def send(self, admin_id: int, *, new: bool = False) -> bool:
        """False when there is no file. Telegram's refusal is raised to the caller."""
        if self._apk is None:
            return False
        title = "Новая версия приложения" if new else "Приложение"
        await self._bot.send_document(
            admin_id,
            FSInputFile(self._apk),
            caption=f"📱 {title} Buyer CRM {self.version}\n{HOW_TO}",
        )
        await asyncio.to_thread(self._remember, admin_id)
        return True

    async def announce(self) -> None:
        """At start: every admin who was not sent this version yet gets it once."""
        if self._apk is None or self._db is None:
            return
        sent = await asyncio.to_thread(self._sent)
        for admin_id in sorted(self._admin_ids):
            if sent.get(str(admin_id)) == self.version:
                continue
            try:
                await self.send(admin_id, new=True)
            except Exception:  # noqa: BLE001 - tried again at the next start
                logger.warning("Could not send the Android app to %s", admin_id, exc_info=True)

    def _sent(self) -> dict[str, str]:
        doc = self._db.get("settings", "android_app") if self._db else None
        return dict((doc or {}).get("sent") or {})

    def _remember(self, admin_id: int) -> None:
        if self._db is None:
            return

        def fn(tx) -> None:
            doc = tx.get("settings", "android_app") or {}
            sent = {**(doc.get("sent") or {}), str(admin_id): self.version}
            tx.set("settings", "android_app", {"sent": sent}, merge=True)

        self._db.run_transaction(fn)
