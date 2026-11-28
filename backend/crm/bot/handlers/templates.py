"""«🔁 Из прошлого заказа» under «❓ Заказ N… — нужно проверить» (the owner,
28.11.2026): the same model is ordered again with a poor photo; an earlier
order of the same brand has a good photo and the right name. The button lists
those orders (full names in the text, numbers on the buttons); a tap puts the
earlier photo, brand, model and category on the new order. No money moves."""

import asyncio

from aiogram import F, Router
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup

from crm.bot import formatting as fmt
from crm.bot.access import HasRole
from crm.domain.enums import Role
from crm.domain.errors import CRMError
from crm.domain.ids import normalize_order_id
from crm.services.common import Actor
from crm.services.container import Services
from crm.services.order_service import OrderUpdate

LIST = "tpl:"  # tpl:{order}
TAKE = "tpa:"  # tpa:{order}:{earlier order}
MAX_SHOWN = 20


def template_button(order_id: str) -> InlineKeyboardButton:
    return InlineKeyboardButton(text="🔁 Из прошлого заказа", callback_data=f"{LIST}{order_id}")


def _line(order) -> str:
    sizes = " / ".join(s for s in (order.size, order.size_kr) if s)
    name = " ".join(p for p in (order.brand, order.model) if p) or "товар"
    return f"<b>{fmt.e(order.id)}</b> · {fmt.e(name)}" + (f" · {fmt.e(sizes)}" if sizes else "")


def build(services: Services) -> Router:
    router = Router(name="templates")

    async def on_list(query: CallbackQuery, actor: Actor | None) -> None:
        order_id = normalize_order_id((query.data or "")[len(LIST) :])
        try:
            found = await asyncio.to_thread(services.orders.similar, actor, order_id)
        except CRMError as exc:
            await query.answer(exc.user_message, show_alert=True)
            return
        await query.answer()
        if query.message is None:
            return
        if not found:
            await query.message.answer(
                f"Для {fmt.e(order_id)} прошлых заказов этого бренда с фото нет."
            )
            return
        shown = found[:MAX_SHOWN]
        buttons = [
            InlineKeyboardButton(text=o.id, callback_data=f"{TAKE}{order_id}:{o.id}") for o in shown
        ]
        rows = [buttons[i : i + 4] for i in range(0, len(buttons), 4)]
        text = "\n".join(
            [
                f"🔁 Откуда взять фото и название для <b>{fmt.e(order_id)}</b>?",
                "",
                *(_line(o) for o in shown),
            ]
        )
        await query.message.answer(text, reply_markup=InlineKeyboardMarkup(inline_keyboard=rows))

    async def on_take(query: CallbackQuery, actor: Actor | None) -> None:
        order_id, _, source_id = (query.data or "")[len(TAKE) :].partition(":")
        try:
            source = await asyncio.to_thread(services.orders.get_order, actor, source_id)
            update = OrderUpdate(
                brand=source.brand,
                model=source.model,
                photo_url=source.photo_url,
                thumbnail_url=source.thumbnail_url,
                **({"category": source.category} if source.category else {}),
            )
            order = await asyncio.to_thread(services.orders.update_details, actor, order_id, update)
        except CRMError as exc:
            await query.answer(exc.user_message, show_alert=True)
            return
        await query.answer("Готово")
        if query.message is not None:
            name = " ".join(p for p in (order.brand, order.model) if p)
            await query.message.edit_text(
                f"✅ <b>{fmt.e(order.id)}</b>: фото и название взяты из "
                f"{fmt.e(source.id)} — {fmt.e(name)}."
            )

    router.callback_query.register(on_list, F.data.startswith(LIST), HasRole(Role.ADMIN))
    router.callback_query.register(on_take, F.data.startswith(TAKE), HasRole(Role.ADMIN))
    return router
