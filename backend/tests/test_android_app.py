"""The APK from the bot: /app and once per new version."""

import re
from pathlib import Path
from types import SimpleNamespace

from crm.bot.android_app import AndroidApp, find_apk
from crm.bot.handlers.app_login import send_app

REPO = Path(__file__).resolve().parents[2]


class FakeBot:
    def __init__(self, blocked=()):
        self.sent, self.blocked = [], set(blocked)

    async def send_document(self, chat_id, document, caption=None):
        if chat_id in self.blocked:
            raise RuntimeError("bot was blocked by the user")
        self.sent.append((chat_id, document.path.name, caption))


def _apk(tmp_path, version):
    path = tmp_path / f"BuyerCRM-{version}.apk"
    path.write_bytes(b"apk")
    return path


def test_the_packed_apk_is_the_version_of_the_android_project():
    gradle = (REPO / "android/app/build.gradle").read_text()
    version = re.search(r'versionName "([^"]+)"', gradle).group(1)
    apk = find_apk()
    assert apk is not None and apk.name == f"BuyerCRM-{version}.apk"
    assert apk.read_bytes()[:2] == b"PK"


async def test_a_new_version_is_sent_once_to_every_admin(db, tmp_path):
    bot = FakeBot()
    admins = frozenset({1, 2})
    await AndroidApp(bot, admins, db, _apk(tmp_path, "1.2")).announce()
    await AndroidApp(bot, admins, db, _apk(tmp_path, "1.2")).announce()  # a restart
    assert [s[:2] for s in bot.sent] == [(1, "BuyerCRM-1.2.apk"), (2, "BuyerCRM-1.2.apk")]

    await AndroidApp(bot, admins, db, _apk(tmp_path, "1.3")).announce()
    assert [s[:2] for s in bot.sent[2:]] == [(1, "BuyerCRM-1.3.apk"), (2, "BuyerCRM-1.3.apk")]


async def test_an_admin_who_blocked_the_bot_gets_it_later(db, tmp_path):
    bot = FakeBot(blocked={1})
    app = AndroidApp(bot, frozenset({1, 2}), db, _apk(tmp_path, "1.2"))
    await app.announce()
    assert [s[0] for s in bot.sent] == [2]
    bot.blocked.clear()
    await app.announce()
    assert [s[0] for s in bot.sent] == [2, 1]


async def test_app_command_always_sends_the_file_to_the_asker(db, tmp_path):
    bot = FakeBot()
    app = AndroidApp(bot, frozenset({1, 2}), db, _apk(tmp_path, "1.2"))
    message = SimpleNamespace(from_user=SimpleNamespace(id=2))
    await send_app(message, app)
    await send_app(message, app)
    assert [s[0] for s in bot.sent] == [2, 2]
    await app.announce()
    assert [s[0] for s in bot.sent] == [2, 2, 1]  # 2 already has it
