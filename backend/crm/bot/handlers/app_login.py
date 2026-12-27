"""«Вход через бота» for the Android app (the owner, 18.12.2026).

The app opens `t.me/<bot>?start=applogin_<id>`; the admin sees the code that
the app shows and allows or refuses. /applogout ends every app sign-in,
/app sends the app itself (the APK file).
"""

import asyncio
import contextlib

from aiogram import F, Router
from aiogram.enums import ChatType
from aiogram.exceptions import TelegramAPIError
from aiogram.filters import Command, CommandObject, CommandStart
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message

from crm.bot.access import HasRole
from crm.bot.android_app import AndroidApp
from crm.bot.handlers.reply import answer_privately
from crm.domain.enums import Role
from crm.domain.errors import CRMError
from crm.services.common import Actor
from crm.services.container import Services

PREFIX = "applogin_"
ALLOW = "applogin:ok:"
DENY = "applogin:no:"


async def on_start(
    message: Message, command: CommandObject, services: Services, actor: Actor
) -> None:
    if message.chat.type != ChatType.PRIVATE or services.app_login is None:
        return
    login_id = (command.args or "")[len(PREFIX) :]
    try:
        info = await asyncio.to_thread(services.app_login.info, actor, login_id)
    except CRMError as exc:
        await message.answer(exc.user_message)
        return
    keyboard = InlineKeyboardMarkup(
        inline_keyboard=[
            [
                InlineKeyboardButton(text="✅ Разрешить вход", callback_data=ALLOW + info.login_id),
                InlineKeyboardButton(text="✖️ Отклонить", callback_data=DENY + info.login_id),
            ]
        ]
    )
    await message.answer(
        "📱 <b>Вход в приложение CRM</b>\n"
        f"Код в приложении должен быть: <b>{info.code}</b>\n\n"
        "Если вы не нажимали «Войти» в приложении или код другой — нажмите «Отклонить».",
        reply_markup=keyboard,
    )


async def on_allow(query: CallbackQuery, services: Services, actor: Actor) -> None:
    login_id = (query.data or "")[len(ALLOW) :]
    try:
        await asyncio.to_thread(services.app_login.approve, actor, login_id, query.from_user.id)
        text = "✅ Вход разрешён — вернитесь в приложение. Выйти везде: /applogout"
    except CRMError as exc:
        text = exc.user_message
    await query.answer()
    if isinstance(query.message, Message):
        with contextlib.suppress(Exception):
            await query.message.edit_text(text)


async def on_deny(query: CallbackQuery, services: Services, actor: Actor) -> None:
    login_id = (query.data or "")[len(DENY) :]
    await asyncio.to_thread(services.app_login.reject, actor, login_id)
    await query.answer("Отклонено")
    if isinstance(query.message, Message):
        with contextlib.suppress(Exception):
            await query.message.edit_text("✖️ Вход в приложение отклонён.")


async def logout_all(message: Message, services: Services, actor: Actor) -> None:
    count = await asyncio.to_thread(services.app_login.logout_all, actor)
    await answer_privately(
        message,
        f"🔒 Вход в приложение отменён на всех телефонах ({count})."
        if count
        else "В приложение сейчас никто не вошёл.",
    )


async def send_app(message: Message, android_app: AndroidApp | None = None) -> None:
    """/app — the APK in the asking admin's private chat, even when asked in a group."""
    try:
        if android_app is not None and await android_app.send(message.from_user.id):
            return
        text = "Файла приложения нет в этой версии CRM."
    except TelegramAPIError:
        text = "Не получилось отправить файл. Напишите боту /start в личку и повторите /app."
    await answer_privately(message, text)


def build() -> Router:
    router = Router(name="app_login")
    router.message.register(
        on_start,
        CommandStart(deep_link=True),
        F.text.contains(f" {PREFIX}"),
        HasRole(Role.ADMIN),
    )
    router.message.register(send_app, Command("app"), HasRole(Role.ADMIN), F.from_user)
    router.message.register(logout_all, Command("applogout"), HasRole(Role.ADMIN))
    router.callback_query.register(on_allow, F.data.startswith(ALLOW), HasRole(Role.ADMIN))
    router.callback_query.register(on_deny, F.data.startswith(DENY), HasRole(Role.ADMIN))
    return router
