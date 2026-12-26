"""Photo → order through the real aiogram Dispatcher, with a fake Telegram and Gemini."""

import asyncio
import io
import threading
import time
from datetime import datetime, timezone
from itertools import count

import pytest
from aiogram import Bot
from aiogram.client.default import DefaultBotProperties
from aiogram.client.session.base import BaseSession
from aiogram.enums import ParseMode
from aiogram.methods import DeleteMessage, GetFile, GetMe, LeaveChat, SendMessage, SendPhoto
from aiogram.types import (
    CallbackQuery,
    Chat,
    ChatMemberLeft,
    ChatMemberMember,
    ChatMemberUpdated,
    File,
    Message,
    PhotoSize,
    Update,
    User,
)
from conftest import ADMIN_TG, CLIENT_TG, START_BALANCE, balance, seed_order
from PIL import Image

from crm.bot.app import create_dispatcher
from crm.config import Settings
from crm.domain.enums import Role
from crm.services.container import build_services
from crm.services.recognition import Recognition, fallback
from crm.storage.blobs import MemoryBlobStorage

pytestmark = pytest.mark.usefixtures("client_doc")

GROUP = -1001234567890
BOT_USER = User(id=42, is_bot=True, first_name="CRM", username="crm_bot")
_ids = count(1000)


def _jpeg() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (640, 480), (30, 120, 200)).save(buffer, format="JPEG")
    return buffer.getvalue()


class FakeTelegram(BaseSession):
    def __init__(self, *, reads_groups=True, broken_download=False):
        super().__init__()
        self.sent: list = []
        self.reads_groups = reads_groups
        self.broken_download = broken_download

    async def make_request(self, bot, method, timeout=None):
        self.sent.append(method)
        if isinstance(method, GetMe):
            return BOT_USER.model_copy(update={"can_read_all_group_messages": self.reads_groups})
        if isinstance(method, GetFile):
            return File(file_id=method.file_id, file_unique_id="u", file_path="photos/p.jpg")
        if isinstance(method, (SendMessage, SendPhoto)):
            return Message(
                message_id=next(_ids),
                date=datetime.now(timezone.utc),
                chat=Chat(id=method.chat_id, type="private"),
                text=getattr(method, "text", None) or getattr(method, "caption", None),
            )
        return True

    async def stream_content(
        self, url, headers=None, timeout=30, chunk_size=65536, raise_for_status=True
    ):
        if self.broken_download:
            raise ConnectionError("download failed")
        yield _jpeg()

    async def close(self):
        pass

    def to(self, chat_id) -> list[str]:
        """Texts and photo captions the bot sent to a chat."""
        return [
            m.text if isinstance(m, SendMessage) else (m.caption or "")
            for m in self.sent
            if isinstance(m, (SendMessage, SendPhoto)) and m.chat_id == chat_id
        ]

    def photos_to(self, chat_id) -> list[SendPhoto]:
        return [m for m in self.sent if isinstance(m, SendPhoto) and m.chat_id == chat_id]

    def deleted(self) -> list[int]:
        return [m.message_id for m in self.sent if isinstance(m, DeleteMessage)]

    def messages(self, chat_id=None) -> list[SendMessage]:
        return [
            m
            for m in self.sent
            if isinstance(m, SendMessage) and (chat_id is None or m.chat_id == chat_id)
        ]


class FakeGemini:
    engine = "gemini-fake"

    def __init__(self, *, not_a_product=False, slow_first=0.0, unsure=False):
        self.not_a_product = not_a_product
        self.unsure = unsure
        self.slow_first = slow_first
        self.calls: list[str | None] = []
        self._lock = threading.Lock()

    def recognize(self, image: bytes, text: str | None) -> Recognition:
        with self._lock:
            self.calls.append(text)
            first = len(self.calls) == 1
        if first and self.slow_first:
            time.sleep(self.slow_first)
        assert image[:4] == b"RIFF"  # the standardised WebP, not the original
        if self.not_a_product:
            return Recognition(not_a_product=True, confidence=0.95, engine=self.engine)
        base = fallback(text)
        if self.unsure:
            return Recognition(size=base.size, link=base.link, confidence=0.3, engine=self.engine)
        return Recognition(
            brand="Nike",
            model=f"Dunk {text or ''}".strip(),
            size=base.size,
            link=base.link,
            confidence=0.9,
            engine=self.engine,
        )


def _settings() -> Settings:
    return Settings(
        bot_token="42:TEST",
        admin_ids=frozenset({ADMIN_TG}),
        allowed_chat_ids=frozenset(),
        gemini_api_key=None,
        log_level="INFO",
    )


@pytest.fixture
def env(db, clock):
    def make(gemini=None, **session_kwargs):
        blobs = MemoryBlobStorage()
        services = build_services(
            db, frozenset({ADMIN_TG}), clock, blob_storage=blobs, recognizer=gemini
        )
        session = FakeTelegram(**session_kwargs)
        bot = Bot(
            "42:TEST", session=session, default=DefaultBotProperties(parse_mode=ParseMode.HTML)
        )
        dp = create_dispatcher(services, _settings())

        async def photo(
            caption=None,
            user_id=CLIENT_TG,
            chat_id=GROUP,
            message_id=None,
            reply_to=None,
            in_group=False,
        ):
            # Orders come from the channel: a channel post has no personal sender.
            channel = chat_id < 0 and not in_group
            chat_type = "private" if chat_id > 0 else ("channel" if channel else "supergroup")
            message = Message(
                message_id=message_id or next(_ids),
                date=datetime.now(timezone.utc),
                chat=Chat(id=chat_id, type=chat_type, title="Заказы"),
                from_user=None if channel else User(id=user_id, is_bot=False, first_name="U"),
                photo=[
                    PhotoSize(file_id="small", file_unique_id="s", width=90, height=90),
                    PhotoSize(file_id="big", file_unique_id="b", width=1280, height=960),
                ],
                caption=caption,
                reply_to_message=reply_to,
            )
            update = (
                Update(update_id=next(_ids), channel_post=message)
                if channel
                else Update(update_id=next(_ids), message=message)
            )
            await dp.feed_update(bot, update)
            return message

        async def edit(original, caption):
            """The channel post edited: a new caption on the same message."""
            edited = original.model_copy(
                update={
                    "caption": caption,
                    "edit_date": int(datetime.now(timezone.utc).timestamp()),
                }
            )
            await dp.feed_update(bot, Update(update_id=next(_ids), edited_channel_post=edited))

        async def text(value, user_id=ADMIN_TG, chat_id=GROUP, reply_to=None):
            chat_type = "private" if chat_id > 0 else "supergroup"
            message = Message(
                message_id=next(_ids),
                date=datetime.now(timezone.utc),
                chat=Chat(id=chat_id, type=chat_type),
                from_user=User(id=user_id, is_bot=False, first_name="U"),
                text=value,
                reply_to_message=reply_to,
            )
            await dp.feed_update(bot, Update(update_id=next(_ids), message=message))

        async def added_by(user_id):
            event = ChatMemberUpdated(
                chat=Chat(id=GROUP, type="supergroup", title="Заказы"),
                from_user=User(id=user_id, is_bot=False, first_name="U"),
                date=datetime.now(timezone.utc),
                old_chat_member=ChatMemberLeft(user=BOT_USER),
                new_chat_member=ChatMemberMember(user=BOT_USER),
            )
            await dp.feed_update(bot, Update(update_id=next(_ids), my_chat_member=event))

        async def press(data, user_id=ADMIN_TG):
            query = CallbackQuery(
                id=str(next(_ids)),
                from_user=User(id=user_id, is_bot=False, first_name="U"),
                chat_instance="1",
                data=data,
                message=Message(
                    message_id=next(_ids),
                    date=datetime.now(timezone.utc),
                    chat=Chat(id=user_id, type="private"),
                    text="?",
                ),
            )
            await dp.feed_update(bot, Update(update_id=next(_ids), callback_query=query))

        return {
            "press": press,
            "services": services,
            "session": session,
            "blobs": blobs,
            "photo": photo,
            "edit": edit,
            "text": text,
            "added_by": added_by,
        }

    return make


async def test_photo_in_group_becomes_an_order_silently(db, env):
    seed_order(db, "N125")
    e = env(FakeGemini())

    await e["photo"]("42 https://shop.example.kr/item/7")

    order = db.get("orders", "N126")
    assert order["status"] == "new" and order["brand"] == "Nike" and order["size"] == "42"
    assert order["source_url"] == "https://shop.example.kr/item/7"
    assert order["photo_url"].endswith(".webp") and len(e["blobs"].files) == 2
    assert order["recognition"]["engine"] == "gemini-fake"
    assert e["session"].to(GROUP) == []  # the bot writes nothing in the group
    assert e["session"].to(ADMIN_TG) == []  # nothing to ask either
    assert balance(db) == START_BALANCE


async def test_redelivered_photo_is_accepted_once(db, env):
    e = env(FakeGemini())
    first = await e["photo"]("42")
    await e["photo"]("42", message_id=first.message_id)

    assert len(db.list_ids("orders")) == 1


async def test_channel_post_is_an_order_for_the_client(db, env):
    e = env(FakeGemini())
    await e["photo"]("42")  # a channel post: no personal sender

    [order_id] = db.list_ids("orders")
    assert db.get("orders", order_id)["created_by"] == f"tg:{GROUP}"
    assert e["session"].to(GROUP) == []


async def test_what_is_not_an_order(db, env):
    e = env(FakeGemini())
    await e["photo"]("42", user_id=CLIENT_TG, in_group=True)  # groups: orders come from the channel
    await e["photo"]("42", user_id=555, chat_id=555)  # a stranger in a private chat
    await e["photo"](
        "42",
        reply_to=Message(
            message_id=1,
            date=datetime.now(timezone.utc),
            chat=Chat(id=GROUP, type="channel"),
            text="где мой заказ?",
        ),
    )  # a reply is conversation
    assert db.list_ids("orders") == []
    assert e["session"].to(GROUP) == []


async def test_admin_in_private_gets_the_order_card(db, env):
    e = env(FakeGemini())
    await e["photo"]("43 https://shop.example.kr/x", user_id=ADMIN_TG, chat_id=ADMIN_TG)
    assert db.list_ids("orders") == []  # the bot asks first (owner, 16.10)
    await e["press"](_new_order_button(e))

    [order_id] = db.list_ids("orders")
    reply = [t for t in e["session"].to(ADMIN_TG) if "принят" in t][0]
    assert f"Заказ {order_id} принят" in reply
    assert "🔒 Ссылка" in reply and "Gemini" in reply and "/buy" in reply


async def test_questions_go_to_the_admin_with_the_photo(db, env):
    e = env(FakeGemini(unsure=True))
    await e["photo"]("вот эти, срочно", user_id=555)

    [order_id] = db.list_ids("orders")
    assert e["session"].to(GROUP) == []
    [question] = e["session"].photos_to(ADMIN_TG)
    assert question.photo == "big"  # the client's own photo, resent by file_id
    assert f"Заказ {order_id}" in question.caption
    assert "модель не распознана" in question.caption and "размер не указан" in question.caption
    assert "t.me/c/1234567890/" in question.caption and "срочно" in question.caption


async def test_not_an_order_goes_to_the_admin_and_add_forces_it(db, env):
    e = env(FakeGemini(not_a_product=True))
    photo = await e["photo"]("вот коробка пришла")

    assert db.list_ids("orders") == []
    [note] = e["session"].to(ADMIN_TG)
    assert "/add" in note and "t.me/c/1234567890/" in note

    await e["text"]("/add", reply_to=photo)
    [order_id] = db.list_ids("orders")
    assert db.get("orders", order_id)["created_by"] == f"tg:{ADMIN_TG}"
    assert f"Заказ {order_id} принят" in e["session"].to(ADMIN_TG)[-1]
    await e["text"]("/add", reply_to=photo)
    assert len(db.list_ids("orders")) == 1
    assert "уже принят" in e["session"].to(ADMIN_TG)[-1]
    assert e["session"].to(GROUP) == []
    assert len(e["session"].deleted()) == 2  # the /add commands are removed from the group


async def test_photos_sent_together_keep_their_order(db, env, monkeypatch):
    seed_order(db, "N125")
    e = env(FakeGemini(slow_first=0.3))  # the first photo is recognised last
    # And the duplicate check of earlier photos is slower too (e.g. network latency).
    intake = e["services"].intake
    real_existing = intake.existing
    delays = iter([0.2, 0.1, 0.0])

    def slow_existing(chat_id, message_id):
        time.sleep(next(delays, 0.0))
        return real_existing(chat_id, message_id)

    monkeypatch.setattr(intake, "existing", slow_existing)

    first, second, third = (next(_ids) for _ in range(3))
    await asyncio.gather(
        e["photo"]("первая 41", message_id=first),
        e["photo"]("вторая 42", message_id=second),
        e["photo"]("третья 43", message_id=third),
    )

    new_ids = [i for i in db.list_ids("orders") if i != "N125"]
    by_message = {db.get("orders", i)["source_message_id"]: i for i in new_ids}
    assert [by_message[m] for m in (first, second, third)] == ["N126", "N127", "N128"]


async def test_without_gemini_the_caption_is_used(db, env):
    e = env(None)
    await e["photo"]("270 https://shop.example.kr/p")

    [order_id] = db.list_ids("orders")
    order = db.get("orders", order_id)
    assert order["size_kr"] == "270" and order["brand"] is None
    assert order["source_url"] == "https://shop.example.kr/p"
    assert e["session"].to(GROUP) == []
    [question] = e["session"].to(ADMIN_TG)
    assert "модель не распознана (GEMINI_API_KEY не задан)" in question


async def test_download_problem_is_reported_to_the_admin(db, env):
    e = env(FakeGemini(), broken_download=True)
    await e["photo"]("42")
    assert db.list_ids("orders") == []
    assert e["session"].to(GROUP) == []
    assert "не принято" in e["session"].to(ADMIN_TG)[0]


async def test_added_to_group_by_admin_stays_silent_and_reports_the_id(db, env):
    e = env(FakeGemini(), reads_groups=False)
    await e["added_by"](ADMIN_TG)

    assert e["session"].to(GROUP) == []
    [note] = e["session"].to(ADMIN_TG)
    assert str(GROUP) in note and "/setprivacy" in note and "ничего не пишу" in note
    assert not any(isinstance(m, LeaveChat) for m in e["session"].sent)


async def test_added_to_group_by_a_stranger_leaves(db, env):
    e = env(FakeGemini())
    await e["added_by"](555)
    assert any(isinstance(m, LeaveChat) for m in e["session"].sent)
    assert e["session"].messages(GROUP) == []
    assert "не администратор" in e["session"].messages(ADMIN_TG)[0].text


async def test_added_by_an_anonymous_admin_explains_how_to_fix(db, env):
    e = env(FakeGemini())
    await e["added_by"](1087968824)
    assert any(isinstance(m, LeaveChat) for m in e["session"].sent)
    assert "Анонимность" in e["session"].messages(ADMIN_TG)[0].text


async def test_setclient_by_reply_keeps_the_balance(db, env):
    e = env(FakeGemini())
    client_message = Message(
        message_id=7,
        date=datetime.now(timezone.utc),
        chat=Chat(id=GROUP, type="supergroup"),
        from_user=User(id=3003, is_bot=False, first_name="Ким", last_name="Мин"),
        text="привет",
    )
    await e["text"]("/setclient", reply_to=client_message)

    client = db.get("client_info", "main_client")
    assert client["telegram_id"] == 3003 and client["name"] == "Ким Мин"
    assert client["balance"] == START_BALANCE  # never touched
    assert e["services"].roles.resolve(3003).value == "client"  # recognised at once
    assert e["services"].roles.resolve(CLIENT_TG) is None
    assert e["session"].to(GROUP) == []  # answered privately
    assert "Раньше был" in e["session"].to(ADMIN_TG)[-1]
    assert e["session"].deleted()  # the command itself is removed from the group


async def test_setclient_rules(db, env):
    e = env(FakeGemini())
    await e["text"](f"/setclient {ADMIN_TG}")
    assert "администратора" in e["session"].to(ADMIN_TG)[-1]
    await e["text"]("/setclient 3003", user_id=CLIENT_TG)  # the client cannot
    await e["text"]("/setclient abc")
    assert "Ответьте командой /setclient" in e["session"].to(ADMIN_TG)[-1]
    assert db.get("client_info", "main_client")["telegram_id"] == CLIENT_TG
    assert e["session"].to(GROUP) == []


async def test_setclient2_adds_a_second_person_on_the_same_account(db, env):
    # The owner, 20.10.2026: a second person sees the same orders and balance.
    e = env(FakeGemini())
    roles = e["services"].roles
    assert roles.resolve(4004) is None
    await e["text"]("/setclient2 4004 Мин")
    assert "Второй человек клиента: Мин" in e["session"].to(ADMIN_TG)[-1]
    stored = db.get("client_info", "main_client")
    assert stored["telegram_id"] == CLIENT_TG and stored["second_telegram_id"] == 4004
    assert roles.resolve(4004) is Role.CLIENT and roles.resolve(CLIENT_TG) is Role.CLIENT
    await e["text"](f"/setclient2 {CLIENT_TG}")
    assert "основного клиента" in e["session"].to(ADMIN_TG)[-1]
    await e["text"]("/setclient2 5005", user_id=CLIENT_TG)  # the client cannot
    assert db.get("client_info", "main_client")["second_telegram_id"] == 4004
    await e["text"]("/setclient2 off")
    assert roles.resolve(4004) is None
    assert db.get("client_info", "main_client")["balance"] == stored["balance"]


def test_notifications_go_to_both_client_people(db, services, admin):
    from crm.domain.notifications import NotificationSettings, NotifyRecipient

    services.clients.set_second(admin, 4004)
    chat_ids = services.notifications._chat_ids(
        NotificationSettings(recipient=NotifyRecipient.CLIENT)
    )
    assert set(chat_ids) == {CLIENT_TG, 4004}


async def test_assistants_get_no_client_access(db, env):
    e = env(FakeGemini())
    for command in ("/balance", "/history", "/order 1", "/shipments"):
        await e["text"](command, user_id=555)
    await e["text"]("/start", user_id=555, chat_id=555)

    assert e["session"].to(GROUP) == []
    assert "закрытая" in e["session"].to(555)[0]  # no menu, no CRM button
    assert e["services"].roles.resolve(555) is None  # the Mini App says "нет доступа"


def test_setclient_creates_a_missing_client_with_zero_balance(db, services, admin):
    from crm.storage.memory import InMemoryDatabase

    # The client_doc fixture seeded one; remove it (there is no delete in the storage port).
    if isinstance(db, InMemoryDatabase):
        db._docs["client_info"].clear()
    else:
        db.client.collection("client_info").document("main_client").delete()

    change = services.clients.set_client(admin, 3003, "Ким")

    assert change.before is None
    stored = db.get("client_info", "main_client")
    assert stored["telegram_id"] == 3003 and stored["balance"] == 0


async def test_quantity_ta_creates_several_orders(db, env):
    gemini = FakeGemini()
    e = env(gemini)
    await e["photo"]("42 3ta")

    assert sorted(db.list_ids("orders")) == ["N1", "N2", "N3"]
    assert gemini.calls == ["42"]  # "3ta" is not shown to Gemini as a size
    sizes = {db.get("orders", i)["size"] for i in ("N1", "N2", "N3")}
    assert sizes == {"42"}
    # Only the first order is tied to the message (its reaction).
    assert db.get("orders", "N1")["source_message_id"] is not None
    assert db.get("orders", "N2")["source_message_id"] is None
    assert any("N1, N2, N3" in t for t in e["session"].to(ADMIN_TG))


async def test_two_links_two_orders_with_their_sizes(db, env):
    e = env(FakeGemini())
    await e["photo"]("https://shop.example.kr/jacket M\nhttps://shop.example.kr/pants 30")

    first, second = db.get("orders", "N1"), db.get("orders", "N2")
    assert (first["source_url"], first["size"]) == ("https://shop.example.kr/jacket", "M")
    assert (second["source_url"], second["size"]) == ("https://shop.example.kr/pants", "30")
    assert first["brand"] is None and second["model"] is None  # several items in one photo
    assert sorted(db.list_ids("orders")) == ["N1", "N2"]


async def test_redelivered_ta_photo_creates_nothing_more(db, env):
    e = env(FakeGemini())
    first = await e["photo"]("42 2ta")
    await e["photo"]("42 2ta", message_id=first.message_id)
    assert sorted(db.list_ids("orders")) == ["N1", "N2"]


class ArrivalGemini(FakeGemini):
    def check_arrival(self, image, **_):
        return {
            "size_seen": "265",
            "matches": False,
            "confidence": 0.9,
            "note": None,
            "review_ko": "디자인이 예쁘고 착용감이 좋아요",
        }


async def test_admin_photo_with_order_number_is_an_arrival(db, env):
    from aiogram.methods import EditMessageText

    from crm.domain.enums import Role
    from crm.services.common import Actor

    e = env(ArrivalGemini())
    seed_order(db, "N5", size="270")
    e["services"].orders.buy(Actor.telegram(ADMIN_TG, Role.ADMIN), "5", 100, 200)

    await e["photo"]("N5", user_id=ADMIN_TG, chat_id=ADMIN_TG)

    order = db.get("orders", "N5")
    assert order["status"] == "warehouse"
    assert order["arrival_check"]["status"] == "mismatch"
    assert order["review_ko"] == "디자인이 예쁘고 착용감이 좋아요"
    assert db.list_ids("orders") == ["N5"]  # not a new order
    [edited] = [m for m in e["session"].sent if isinstance(m, EditMessageText)]
    assert "Размер не тот" in edited.text and "<code>디자인이" in edited.text


async def test_admin_photo_without_a_number_asks_which_order(db, env):
    from crm.domain.enums import Role
    from crm.services.common import Actor

    e = env(ArrivalGemini())
    seed_order(db, "N5", size="270")
    e["services"].orders.buy(Actor.telegram(ADMIN_TG, Role.ADMIN), "5", 100, 200)

    await e["photo"]("42", user_id=ADMIN_TG, chat_id=ADMIN_TG)
    assert db.list_ids("orders") == ["N5"]  # nothing created yet
    markup = _last_markup(e)
    pick = markup.inline_keyboard[0][0]
    assert pick.text.startswith("N5") and pick.callback_data.endswith(":N5")
    assert markup.inline_keyboard[-1][0].text == "➕ Это новый заказ"

    await e["press"](pick.callback_data)
    assert db.get("orders", "N5")["status"] == "warehouse"
    assert db.list_ids("orders") == ["N5"]


def _last_markup(e):
    from aiogram.methods import SendMessage

    asked = [m for m in e["session"].sent if isinstance(m, SendMessage) and m.reply_markup]
    return asked[-1].reply_markup


def _new_order_button(e) -> str:
    return _last_markup(e).inline_keyboard[-1][0].callback_data


async def test_photo_series_first_is_checked_rest_go_to_the_card(db, env):
    from crm.domain.enums import Role
    from crm.services.common import Actor

    gemini = ArrivalGemini()
    calls = []
    original = gemini.check_arrival
    gemini.check_arrival = lambda image, **kw: calls.append(1) or original(image, **kw)
    e = env(gemini)
    seed_order(db, "N5", size="270")
    e["services"].orders.buy(Actor.telegram(ADMIN_TG, Role.ADMIN), "5", 100, 200)

    await e["photo"]("N5", user_id=ADMIN_TG, chat_id=ADMIN_TG)
    await e["photo"](None, user_id=ADMIN_TG, chat_id=ADMIN_TG)
    await e["photo"](None, user_id=ADMIN_TG, chat_id=ADMIN_TG)

    order = db.get("orders", "N5")
    assert len(calls) == 1  # only the first photo goes to Gemini
    assert order["arrival_photo_url"] and len(order["arrival_photos"]) == 2
    assert db.list_ids("orders") == ["N5"]


async def test_photo_series_without_number_asks_once(db, env):
    from crm.domain.enums import Role
    from crm.services.common import Actor

    e = env(ArrivalGemini())
    seed_order(db, "N5", size="270")
    e["services"].orders.buy(Actor.telegram(ADMIN_TG, Role.ADMIN), "5", 100, 200)

    for _ in range(3):
        await e["photo"](None, user_id=ADMIN_TG, chat_id=ADMIN_TG)
    questions = [t for t in e["session"].to(ADMIN_TG) if "Какой это заказ" in t]
    assert len(questions) == 1

    await e["press"](_last_markup(e).inline_keyboard[0][0].callback_data)
    order = db.get("orders", "N5")
    assert order["status"] == "warehouse" and len(order["arrival_photos"]) == 2


async def test_album_sent_at_once_is_one_series(db, env):
    import asyncio

    from crm.domain.enums import Role
    from crm.services.common import Actor

    gemini = ArrivalGemini()
    calls = []
    original = gemini.check_arrival
    gemini.check_arrival = lambda image, **kw: calls.append(1) or original(image, **kw)
    e = env(gemini)
    seed_order(db, "N5", size="270")
    e["services"].orders.buy(Actor.telegram(ADMIN_TG, Role.ADMIN), "5", 100, 200)

    # An album: Telegram delivers the photos together, they are handled concurrently.
    await asyncio.gather(
        e["photo"]("N5", user_id=ADMIN_TG, chat_id=ADMIN_TG),
        e["photo"](None, user_id=ADMIN_TG, chat_id=ADMIN_TG),
        e["photo"](None, user_id=ADMIN_TG, chat_id=ADMIN_TG),
    )
    order = db.get("orders", "N5")
    assert len(calls) == 1 and len(order["arrival_photos"]) == 2


async def test_album_without_number_asks_once(db, env):
    import asyncio

    from crm.domain.enums import Role
    from crm.services.common import Actor

    e = env(ArrivalGemini())
    seed_order(db, "N5", size="270")
    e["services"].orders.buy(Actor.telegram(ADMIN_TG, Role.ADMIN), "5", 100, 200)
    await asyncio.gather(*(e["photo"](None, user_id=ADMIN_TG, chat_id=ADMIN_TG) for _ in range(3)))
    assert len([t for t in e["session"].to(ADMIN_TG) if "Какой это заказ" in t]) == 1
    await e["press"](_last_markup(e).inline_keyboard[0][0].callback_data)
    assert len(db.get("orders", "N5")["arrival_photos"]) == 2


async def test_admin_link_in_private_becomes_a_showcase_draft(db, env):
    from aiogram.methods import EditMessageText

    e = env(FakeGemini())

    class Fetcher:
        def html(self, url):
            return "<html><head><title>Item</title></head></html>", url

        def image(self, url):
            return _jpeg()

    e["services"].showcase._fetcher = Fetcher()
    await e["text"]("вот https://shop.example.kr/item/9", user_id=ADMIN_TG, chat_id=ADMIN_TG)

    [item] = db.query("showcase")
    assert item[1]["url"] == "https://shop.example.kr/item/9" and item[1]["status"] == "draft"
    [edited] = [m for m in e["session"].sent if isinstance(m, EditMessageText)]
    assert "Черновик витрины" in edited.text
    # No price on that page: the bot sends the page as a file by itself.
    from aiogram.methods import SendDocument

    [page] = [m for m in e["session"].sent if isinstance(m, SendDocument)]
    assert "пока прочитать не может" in page.caption
    await e["text"]("https://shop.example.kr/item/9", user_id=CLIENT_TG, chat_id=CLIENT_TG)
    assert len(db.query("showcase")) == 1  # the client cannot add cards


async def test_size_written_into_the_caption_later_is_taken(db, env):
    """The owner (12.11.2026): the post had no caption, «39» was added by
    editing it; the bot had already asked «размер не указан»."""
    e = env(FakeGemini())
    post = await e["photo"](None)
    [order_id] = db.list_ids("orders")
    assert not db.get("orders", order_id).get("size")
    await e["edit"](post, "39")
    order = db.get("orders", order_id)
    assert order["size"] == "39" and order["status"] == "new"
    assert any("дописал размер" in t and "39" in t for t in e["session"].to(ADMIN_TG))
    # A size already there is never replaced.
    await e["edit"](post, "41")
    assert db.get("orders", order_id)["size"] == "39"


async def test_question_offers_the_photo_and_name_of_an_earlier_order(db, env):
    """«🔁 Из прошлого заказа» under «❓ нужно проверить» (the owner, 28.11.2026)."""
    from aiogram.methods import EditMessageText, SendMessage, SendPhoto

    seed_order(
        db,
        "N1",
        brand="Nike",
        model="Air Max 95",
        photo_url="/media/orders/good.webp",
        thumbnail_url="/media/orders/good_t.webp",
        category="shoes",
    )
    e = env(FakeGemini())
    await e["photo"]("NIKE")  # brand only, no size: the bot asks
    [order_id] = [i for i in db.list_ids("orders") if i != "N1"]
    question = [
        m
        for m in e["session"].sent
        if isinstance(m, (SendMessage, SendPhoto))
        and "нужно проверить" in (m.caption or m.text or "")
    ][-1]
    first = question.reply_markup.inline_keyboard[0][0]
    assert first.text == "🔁 Из прошлого заказа"
    await e["press"](first.callback_data)
    listing = e["session"].messages(ADMIN_TG)[-1]
    assert "<b>N1</b> · Nike Air Max 95" in listing.text
    take = listing.reply_markup.inline_keyboard[0][0]
    assert take.text == "N1"
    await e["press"](take.callback_data)
    # 26.12.2026: first a question — take everything, or only the photo and name.
    assert db.get("orders", order_id)["model"] != "Air Max 95"
    asked = [m for m in e["session"].sent if isinstance(m, EditMessageText)][-1]
    yes, no = asked.reply_markup.inline_keyboard[0]
    assert "размер" in asked.text and yes.text == "✅ Да, всё"
    await e["press"](no.callback_data)
    order = db.get("orders", order_id)
    assert (order["brand"], order["model"]) == ("Nike", "Air Max 95")
    assert order["photo_url"] == "/media/orders/good.webp" and order["category"] == "shoes"
    edited = [m for m in e["session"].sent if isinstance(m, EditMessageText)][-1]
    assert "взяты из N1" in edited.text
    await e["press"](first.callback_data, user_id=CLIENT_TG)  # not an admin: nothing
    assert e["session"].messages(CLIENT_TG) == []


async def test_finished_button_ends_the_series_at_once(db, env):
    """«✅ Закончил — следующий заказ» (the owner, 06.12.2026): the next photo is
    another order, without waiting for the pause to run out."""
    from aiogram.methods import EditMessageText

    from crm.bot.handlers.arrival import SERIES_SECONDS
    from crm.domain.enums import Role
    from crm.services.common import Actor

    assert SERIES_SECONDS == 10
    e = env(ArrivalGemini())
    admin = Actor.telegram(ADMIN_TG, Role.ADMIN)
    for n in (5, 6):
        seed_order(db, f"N{n}", size="270")
        e["services"].orders.buy(admin, str(n), 100, 200)

    await e["photo"]("N5", user_id=ADMIN_TG, chat_id=ADMIN_TG)
    result = [m for m in e["session"].sent if isinstance(m, EditMessageText)][-1]
    buttons = [b for row in result.reply_markup.inline_keyboard for b in row]
    assert [b.text for b in buttons] == ["✅ Закончил — следующий заказ", "📦 Пришло на склад"]
    await e["press"](buttons[0].callback_data)
    assert "Какой заказ пришёл" in e["session"].to(ADMIN_TG)[-1]
    await e["photo"](None, user_id=ADMIN_TG, chat_id=ADMIN_TG)  # right away
    assert db.get("orders", "N5").get("arrival_photos", []) == []  # not added to N5
    assert "Какой это заказ" in e["session"].to(ADMIN_TG)[-1]
