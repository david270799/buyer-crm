"""«🔁 Из прошлого заказа» under «❓ Заказ N… — нужно проверить» (the owner,
28.11.2026): the same model is ordered again with a poor photo; an earlier
order of the same brand has a good photo and the right name. The button lists
those orders (full names in the text, numbers on the buttons). A tap asks
(26.12.2026) whether to take everything: «Да» — also sizes, prices, shop and
its link; «Нет» — only the photo, brand, model and category. No money moves."""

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

LIST = "tpl:"  # tpl:{order}
TAKE = "tpa:"  # tpa:{order}:{earlier order} → the question
ALL = "tpy:"  # tpy:{order}:{earlier order} — everything
BASIC = "tpn:"  # tpn:{order}:{earlier order} — photo and name only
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

    async def on_take(query: CallbackQuery) -> None:
        pair = (query.data or "")[len(TAKE) :]
        order_id, _, source_id = pair.partition(":")
        await query.answer()
        if query.message is None:
            return
        keyboard = InlineKeyboardMarkup(
            inline_keyboard=[
                [
                    InlineKeyboardButton(text="✅ Да, всё", callback_data=f"{ALL}{pair}"),
                    InlineKeyboardButton(
                        text="Нет, фото и название", callback_data=f"{BASIC}{pair}"
                    ),
                ]
            ]
        )
        await query.message.edit_text(
            f"🔁 Взять из <b>{fmt.e(source_id)}</b> для <b>{fmt.e(order_id)}</b> ещё и размер, "
            "цены, ссылку и магазин?",
            reply_markup=keyboard,
        )

    async def on_apply(query: CallbackQuery, actor: Actor | None) -> None:
        data = query.data or ""
        everything = data.startswith(ALL)
        order_id, _, source_id = data[len(ALL) :].partition(":")
        try:
            order = await asyncio.to_thread(
                services.orders.take_from, actor, order_id, source_id, everything=everything
            )
        except CRMError as exc:
            await query.answer(exc.user_message, show_alert=True)
            return
        await query.answer("Готово")
        if query.message is not None:
            name = " ".join(p for p in (order.brand, order.model) if p)
            what = "фото, название, размер, цены и магазин" if everything else "фото и название"
            note = ""
            if everything and order.status.value != "new":
                note = "\nЦены не менялись: заказ уже выкуплен."
            await query.message.edit_text(
                f"✅ <b>{fmt.e(order.id)}</b>: {what} взяты из {fmt.e(source_id)} — "
                f"{fmt.e(name)}.{note}"
            )

    router.callback_query.register(on_list, F.data.startswith(LIST), HasRole(Role.ADMIN))
    router.callback_query.register(on_take, F.data.startswith(TAKE), HasRole(Role.ADMIN))
    router.callback_query.register(
        on_apply, F.data.startswith(ALL) | F.data.startswith(BASIC), HasRole(Role.ADMIN)
    )
    return router
