"""Telegram message texts (HTML parse mode). Every dynamic value goes through `e()`."""

import html
from decimal import Decimal

from crm.domain.enums import (
    LEDGER_LABELS_RU,
    STATUS_FLOW,
    STATUS_ICONS,
    STATUS_LABELS_RU,
    LedgerType,
    OrderStatus,
    Role,
)
from crm.domain.events import Event, EventType
from crm.domain.models import ClientInfo, LedgerEntry, Order, Shipment
from crm.domain.money import format_krw, format_usd
from crm.domain.notifications import (
    LEVEL_LABELS,
    RECIPIENT_LABELS,
    NotificationSettings,
    NotifyRecipient,
)
from crm.domain.size_label import size_text
from crm.domain.timeutil import format_date, format_datetime
from crm.domain.views import order_view
from crm.services.client_service import ClientChange
from crm.services.finance_service import BalanceView, LedgerResult
from crm.services.ledger import BalanceChange
from crm.services.order_service import (
    BulkResult,
    BuyResult,
    CancelResult,
    DeletePreview,
    DeleteResult,
    RebuyResult,
)
from crm.services.profit_service import ProfitResult
from crm.services.server_status import ServerStatus
from crm.services.shipment_service import ShipmentUpdateResult, ShipResult


def e(value: object) -> str:
    return html.escape(str(value), quote=False)


def _ids(ids: list[str]) -> str:
    return ", ".join(e(i) for i in ids)


def status_label(status: OrderStatus | None) -> str:
    return STATUS_LABELS_RU[status] if status else "Неизвестный статус"


def stepper(status: OrderStatus | None) -> str:
    """`● ● ● ○ ○` along NEW → BOUGHT → WAREHOUSE → CARGO → DELIVERED."""
    if status is OrderStatus.CANCELLED:
        return "✖️ Отменён"
    if status not in STATUS_FLOW:
        return "○ ○ ○ ○ ○"
    reached = STATUS_FLOW.index(status)
    return " ".join("●" if i <= reached else "○" for i in range(len(STATUS_FLOW)))


def _money(amount: int | None) -> str:
    return format_krw(amount) if amount is not None else "—"


def _order_heading(order: Order) -> str:
    icon = STATUS_ICONS.get(order.status, "•") if order.status else "•"
    return f"{icon} <b>{e(order.id)}</b> · {e(status_label(order.status))}"


def order_details(order: Order, role: Role) -> str:
    """`role` is the audience of the message (see crm.bot.access.audience_for)."""
    view = order_view(order, role)
    lines = [_order_heading(order)]
    title = " ".join(part for part in (view["brand"], view["model"]) if part)
    if title:
        lines.append(e(title))
    if size_text(view["size"], view.get("size_kr")):
        lines.append(f"Размер: {e(size_text(view['size'], view.get('size_kr')))}")
    lines.append(f"Цена: {_money(view['client_price'])}")
    if role is Role.ADMIN:
        lines.append(
            f"Закупка: {_money(view['purchase_price'])} · Прибыль: {_money(view['profit'])}"
        )
        lines.append(f"Списано с баланса: {_money(view['charged_amount_krw'])}")
    lines.append(stepper(order.status))
    if view["cargo_code"]:
        lines.append(f"Трек: <code>{e(view['cargo_code'])}</code>")
    if view["shipment_id"]:
        lines.append(f"Отправка: {e(view['shipment_id'])}")
    if role is Role.ADMIN and view["source_url"]:
        lines.append(f"🔒 Ссылка: {e(view['source_url'])}")
    if view["attention_required"]:
        lines.append("⚠️ <b>Требуется внимание</b>")
    if view["client_comment"]:
        lines.append(f"💬 {e(view['client_comment'])}")
    if role is Role.ADMIN and view.get("internal_comment"):
        lines.append(f"🔒 {e(view['internal_comment'])}")
    stamps = view["timestamps"]
    for name, caption in (
        ("created_at", "Создан"),
        ("bought_at", "Выкуплен"),
        ("warehouse_at", "На складе"),
        ("cargo_at", "Отправлен"),
        ("delivered_at", "Доставлен"),
        ("cancelled_at", "Отменён"),
    ):
        if name in stamps:
            lines.append(f"<i>{caption}: {e(format_datetime(stamps[name]))}</i>")
    return "\n".join(lines)


def _balance_line(before: int, after: int) -> str:
    return f"Баланс: {format_krw(before)} → <b>{format_krw(after)}</b>"


def buy_result(result: BuyResult, audience: Role) -> str:
    """`audience` is CLIENT outside a private admin chat: no purchase price or profit."""
    order = result.order
    if result.already_done:
        return (
            f"ℹ️ Заказ <b>{e(order.id)}</b> уже выкуплен с этими ценами.\n"
            "Повторного списания нет, баланс не изменился."
        )
    lines = [f"✅ Заказ <b>{e(order.id)}</b> выкуплен"]
    if order.title:
        sizes = size_text(order.size, order.size_kr)
        lines.append(e(order.title) + (f" · {e(sizes)}" if sizes else ""))
    if audience is Role.ADMIN:
        lines += [
            f"Закупка: {_money(order.purchase_price)}",
            f"Клиенту: {_money(order.client_price)}",
            f"Прибыль: {_money(order.profit)}",
        ]
        if order.profit is not None and order.profit < 0:
            lines.append("⚠️ Прибыль отрицательная — проверьте цены.")
    else:
        lines.append(f"Цена: {_money(order.client_price)}")
    if result.change:
        lines.append(_balance_line(result.change.balance_before, result.change.balance_after))
    return "\n".join(lines)


def rebuy_result(result: RebuyResult, audience: Role) -> str:
    order = result.order
    if result.already_done:
        return f"ℹ️ Заказ <b>{e(order.id)}</b> уже выкуплен с этими данными — ничего не изменилось."
    lines = [f"🔁 Заказ <b>{e(order.id)}</b> перезаказан"]
    if audience is Role.ADMIN:
        lines.append(
            f"Закупка: {_money(order.purchase_price)} · Клиенту: {_money(order.client_price)} · "
            f"Прибыль: {_money(order.profit)}"
        )
    else:
        lines.append(f"Цена: {_money(order.client_price)}")
    if result.change:
        lines.append(_balance_line(result.change.balance_before, result.change.balance_after))
    else:
        lines.append("Цена для клиента не изменилась — баланс тот же.")
    return "\n".join(lines)


def cancel_result(result: CancelResult) -> str:
    order_id = e(result.order.id)
    if result.already_done:
        return f"ℹ️ Заказ <b>{order_id}</b> уже отменён. Повторного возврата нет."
    lines = [f"✖️ Заказ <b>{order_id}</b> отменён"]
    if result.change:
        lines.append(f"Возврат на баланс: {format_krw(result.refunded_krw, signed=True)}")
        lines.append(_balance_line(result.change.balance_before, result.change.balance_after))
    else:
        lines.append("Списаний по заказу не было — баланс не изменился.")
    return "\n".join(lines)


def _bulk_tail(
    not_found: list[str],
    skipped: list[tuple[str, str]],
    unchanged_label: str,
    unchanged: list[str],
) -> list[str]:
    lines = []
    if unchanged:
        lines.append(f"ℹ️ {unchanged_label}: {_ids(unchanged)}")
    if not_found:
        lines.append(f"⚠️ Не найдено: {_ids(not_found)}")
    if skipped:
        lines.append("⏭ Пропущено:")
        lines += [f" • {e(order_id)} — {e(reason)}" for order_id, reason in skipped]
    return lines


def delete_preview(preview: DeletePreview) -> str:
    if not preview.orders:
        lines = ["Удалять нечего."]
        lines += _bulk_tail(preview.not_found, preview.skipped, "", [])
        return "\n".join(lines)
    lines = [f"🗑 <b>Удалить {len(preview.orders)} заказ(ов)?</b> Это нельзя отменить."]
    for order in preview.orders:
        charged = (
            f" · вернётся {format_krw(order.charged_amount_krw)}"
            if order.charged_amount_krw
            else ""
        )
        lines.append(f" • <b>{e(order.id)}</b> {e(order.title or '')}{charged}")
    if preview.refund_krw:
        lines.append(f"Возврат на баланс: {format_krw(preview.refund_krw, signed=True)}")
    lines.append("Заказ пропадёт у клиента и из истории; в журнале действий запись останется.")
    lines += _bulk_tail(preview.not_found, preview.skipped, "", [])
    return "\n".join(lines)


def delete_result(result: DeleteResult) -> str:
    lines = []
    if result.deleted:
        lines.append(f"🗑 Удалено: {_ids(result.deleted)}")
    if result.change:
        lines.append(f"Возврат на баланс: {format_krw(result.refunded_krw, signed=True)}")
        lines.append(_balance_line(result.change.balance_before, result.change.balance_after))
    lines += _bulk_tail(result.not_found, result.skipped, "", [])
    if result.deleted and result.next_order_id:
        lines.append(f"Следующий новый заказ получит номер <b>{e(result.next_order_id)}</b>.")
    return "\n".join(lines) or "Удалять нечего."


def status_result(status: OrderStatus, result: BulkResult) -> str:
    lines = [f"{STATUS_ICONS[status]} Статус «{e(STATUS_LABELS_RU[status])}»"]
    if result.updated:
        lines.append(f"✅ Обновлено: {_ids(result.updated)}")
    lines += _bulk_tail(result.not_found, result.skipped, "Уже в этом статусе", result.unchanged)
    if len(lines) == 1:
        lines.append("Нечего обновлять.")
    return "\n".join(lines)


def _shipment_title(shipment: Shipment) -> str:
    number = f" #{shipment.shipment_number}" if shipment.shipment_number else ""
    return f"Отправка{number} · {e(shipment.id)}"


def cargo_result(result: ShipResult) -> str:
    lines: list[str] = []
    if result.shipment is not None:
        verb = "📦 Создана" if result.created else "📦"
        lines.append(f"{verb} {_shipment_title(result.shipment)}")
        if result.shipment.tracking_code:
            lines.append(f"Трек: <code>{e(result.shipment.tracking_code)}</code>")
    if result.added:
        lines.append(f"✅ Обновлено: {_ids(result.added)}")
    elif result.shipment is None:
        lines.append("ℹ️ Ни один заказ не отправлен — отправка не создана.")
    lines += _bulk_tail(
        result.not_found, result.skipped, "Уже в этой отправке", result.already_in_shipment
    )
    if result.shipping_change:
        lines.append(_shipping_line(result.shipping_change))
    return "\n".join(lines)


def _shipping_line(change: BalanceChange) -> str:
    return (
        f"🚚 Доставка: {format_krw(change.amount_krw, signed=True)}\n"
        f"{_balance_line(change.balance_before, change.balance_after)}"
    )


def shipment_updated(result: ShipmentUpdateResult) -> str:
    lines = [f"✅ {_shipment_title(result.shipment)} обновлена"]
    if result.shipment.shipping_cost_krw is not None:
        lines.append(f"Стоимость доставки: {format_krw(result.shipment.shipping_cost_krw)}")
    if result.shipping_change:
        lines.append(_shipping_line(result.shipping_change))
    else:
        lines.append("Баланс не изменился.")
    return "\n".join(lines)


def shipment_details(shipment: Shipment, orders: list[Order]) -> str:
    lines = [f"📦 <b>{_shipment_title(shipment)}</b>"]
    date = shipment.shipment_date or shipment.created_at
    lines.append(f"Дата: {e(format_date(date))}")
    if shipment.tracking_code:
        lines.append(f"Трек: <code>{e(shipment.tracking_code)}</code>")
    if shipment.box_number:
        lines.append(f"Коробка: {e(shipment.box_number)}")
    if shipment.weight_kg is not None:
        lines.append(f"Вес: {e(f'{shipment.weight_kg:g}')} кг")
    if shipment.shipping_cost_krw is not None:
        lines.append(f"Доставка: {format_krw(shipment.shipping_cost_krw)}")
    if shipment.comment:
        lines.append(f"💬 {e(shipment.comment)}")
    lines.append(f"Товаров: {len(shipment.order_ids)}")
    by_id = {order.id: order for order in orders}
    for order_id in shipment.order_ids:
        order = by_id.get(order_id)
        title = order.title if order and order.title else ""
        price = f" · {_money(order.client_price)}" if order else ""
        lines.append(f" • {e(order_id)} {e(title)}{price}".rstrip())
    return "\n".join(lines)


def shipments_list(shipments: list[Shipment]) -> str:
    if not shipments:
        return "📦 Отправок пока нет."
    lines = ["📦 <b>Отправки</b>"]
    for shipment in shipments:
        weight = f" · {shipment.weight_kg:g} кг" if shipment.weight_kg is not None else ""
        date = format_date(shipment.shipment_date or shipment.created_at)
        lines.append(
            f"{_shipment_title(shipment)} · {e(date)} · {len(shipment.order_ids)} шт.{e(weight)}"
        )
    return "\n".join(lines)


def balance(view: BalanceView) -> str:
    lines = ["💰 <b>Баланс</b>"]
    krw = format_krw(view.balance_krw)
    lines.append(f"🔴 <b>{krw}</b> (долг)" if view.balance_krw < 0 else f"<b>{krw}</b>")
    if view.balance_usd is not None and view.krw_per_usd is not None:
        lines.append(f"{format_usd(view.balance_usd)}  <i>(курс {_rate(view.krw_per_usd)} ₩/$)</i>")
    else:
        lines.append("<i>Курс USD не задан.</i>")
    return "\n".join(lines)


def _rate(rate: Decimal) -> str:
    return f"{rate.normalize():,f}"


def rate_set(rate: Decimal) -> str:
    return f"✅ Курс обновлён: 1 $ = {_rate(rate)} ₩"


def rate_current(rate: Decimal | None) -> str:
    if rate is None:
        return "Курс USD не задан. Установить: /rate 1350"
    return f"Текущий курс: 1 $ = {_rate(rate)} ₩\nИзменить: /rate 1350"


def profit_result(result: ProfitResult) -> str:
    entry = result.entry
    if result.already_done:
        return "ℹ️ Эта запись прибыли уже сделана."
    lines = [f"💰 Прибыль: {format_krw(entry.amount_krw, signed=True)}"]
    if entry.comment:
        lines.append(f"💬 {e(entry.comment)}")
    lines.append("Видите только вы; баланс клиента не изменился.")
    return "\n".join(lines)


def ledger_result(result: LedgerResult) -> str:
    entry = result.entry
    label = LEDGER_LABELS_RU.get(entry.type, "Операция") if entry.type else "Операция"
    if result.already_done:
        return f"ℹ️ Эта операция уже была проведена ({e(label)}). Баланс не изменился."
    lines = [f"✅ {e(label)}: {format_krw(entry.amount_krw, signed=True)}"]
    if entry.comment:
        lines.append(f"💬 {e(entry.comment)}")
    lines.append(_balance_line(entry.balance_before, entry.balance_after))
    return "\n".join(lines)


def _ledger_subject(entry: LedgerEntry) -> str:
    label = LEDGER_LABELS_RU.get(entry.type, "Операция") if entry.type else "Операция"
    if entry.type is LedgerType.SHIPPING_CHARGE:
        return entry.comment or f"{label} · {entry.shipment_id}"
    if entry.order_id:
        parts = [entry.order_id, entry.comment]
        if entry.type is LedgerType.ORDER_REFUND:
            parts.insert(0, "Возврат")
        return " · ".join(part for part in parts if part)
    return f"{label} · {entry.comment}" if entry.comment else label


def history(entries: list[LedgerEntry]) -> str:
    if not entries:
        return "🧾 История баланса пуста."
    lines = ["🧾 <b>История баланса</b>"]
    for entry in entries:
        subject = _ledger_subject(entry)
        lines.append(
            f"\n<i>{e(format_date(entry.created_at))}</i> · {e(subject)}\n"
            f"<b>{format_krw(entry.amount_krw, signed=True)}</b>"
        )
    return "\n".join(lines)


EVENT_ICONS = {
    EventType.ORDER_CREATED: "🆕",
    EventType.ORDER_BOUGHT: "🛍",
    EventType.ORDER_REBOUGHT: "🔁",
    EventType.ORDER_CANCELLED: "✖️",
    EventType.ORDER_WAREHOUSE: "📦",
    EventType.ORDER_DELIVERED: "✅",
    EventType.ORDER_STATUS: "•",
    EventType.ORDER_DISCOUNT: "🎁",
    EventType.COMMENT: "💬",
    EventType.ATTENTION: "⚠️",
    EventType.SHIPMENT_SENT: "🚚",
    EventType.SHIPMENT_UPDATED: "🚚",
    EventType.SHIPPING_COST: "💸",
    EventType.DEPOSIT: "💰",
    EventType.ADJUSTMENT: "⚖️",
    EventType.RATE: "💱",
    EventType.DEBT_WARNING: "⚠️",
    EventType.SHOWCASE_UPDATED: "🛍",
}


def notification(event: Event) -> str:
    """A private-chat notification: the same client-safe text as the bell."""
    icon = EVENT_ICONS.get(event.type, "🔔") if event.type else "🔔"
    lines = [f"{icon} <b>{e(event.title)}</b>"]
    if event.body:
        lines.append(e(event.body))
    if event.amount_krw:
        lines.append(f"Баланс: <b>{format_krw(event.amount_krw, signed=True)}</b>")
    return "\n".join(lines)


def notify_settings(settings: NotificationSettings, client_has_telegram: bool) -> str:
    lines = [
        "<b>Уведомления в Telegram</b>",
        f"Кому: {RECIPIENT_LABELS[settings.recipient]}",
        f"Что: {LEVEL_LABELS[settings.level]}",
    ]
    if (
        settings.recipient in (NotifyRecipient.CLIENT, NotifyRecipient.BOTH)
        and not client_has_telegram
    ):
        lines.append("⚠️ У клиента не указан Telegram ID — отправлять некому.")
    if settings.has_recent_error and settings.last_error:
        lines.append(f"⚠️ Последняя отправка не удалась: {e(settings.last_error)}")
    lines.append(
        "\n/notify off — выключить\n/notify me — только мне (проверка)\n"
        "/notify client — клиенту\n/notify both — мне и клиенту\n"
        "/notify important | all — только важные или все"
    )
    return "\n".join(lines)


def _threads(n: int) -> str:
    if n % 10 == 1 and n % 100 != 11:
        return "поток"
    if 2 <= n % 10 <= 4 and not 12 <= n % 100 <= 14:
        return "потока"
    return "потоков"


def _gb(mb: int) -> str:
    return f"{mb / 1024:.1f} ГБ"


def server_status(status: ServerStatus) -> str:
    """/server: memory, disk and processor in plain words."""
    load1, load5, load15 = status.load
    share = load1 / max(1, status.cpus)
    mood = "почти не загружен" if share < 0.3 else "средняя нагрузка" if share < 0.7 else "загружен"
    lines = ["🖥 <b>Сервер</b>"]
    lines.append(
        f"Процессор: {status.cpus} {_threads(status.cpus)} · {mood} "
        f"(нагрузка {load1:g} / {load5:g} / {load15:g} за 1 / 5 / 15 мин)"
    )
    if status.cpu_temp_c is not None:
        temp = status.cpu_temp_c
        note = (
            " ⚠️ горячо — проверьте вентилятор и пыль"
            if temp >= 85
            else " · тёплый, но в норме"
            if temp >= 70
            else " · норма"
        )
        lines.append(f"Температура процессора: {temp:g} °C{note}")
    used = status.mem_used_mb
    if used is not None and status.mem_total_mb:
        percent = round(used * 100 / status.mem_total_mb)
        lines.append(
            f"Память: занято {_gb(used)} из {_gb(status.mem_total_mb)} ({percent} %) · "
            f"свободно {_gb(status.mem_available_mb or 0)}"
        )
    used_disk = round(status.disk_total_gb - status.disk_free_gb, 1)
    lines.append(
        f"Диск: занято {used_disk:g} из {status.disk_total_gb:g} ГБ · "
        f"свободно {status.disk_free_gb:g} ГБ"
    )
    if status.crm_mb is not None:
        lines.append(f"CRM сама занимает: {status.crm_mb} МБ памяти")
    if status.uptime_s is not None:
        days, rest = divmod(status.uptime_s, 86400)
        lines.append(f"Работает без перезагрузки: {days} дн. {rest // 3600} ч")
    if status.small_apps_left is not None:
        lines.append(
            f"\nСвободной памяти хватит ещё примерно на <b>{status.small_apps_left}</b> небольших "
            "приложений (бот или сайт ~150 МБ); тяжёлым (медиасервер, облако) нужно 1–4 ГБ каждому."
        )
    return "\n".join(lines)


def second_client_set(client: ClientInfo) -> str:
    if client.second_telegram_id is None:
        return "✅ Второй человек клиента убран: в CRM снова входит только основной клиент."
    who = f"<code>{client.second_telegram_id}</code>"
    if client.second_name:
        who = f"{e(client.second_name)} ({who})"
    return (
        f"✅ Второй человек клиента: {who}\n"
        "Видит то же, что клиент: заказы, баланс, отправки, витрину; получает те же уведомления. "
        "Чтобы открыть CRM, ему нужно написать боту /start."
    )


def client_set(change: ClientChange) -> str:
    after = change.after
    who = (
        f"{e(after.name)} (<code>{after.telegram_id}</code>)"
        if after.name
        else (f"<code>{after.telegram_id}</code>")
    )
    lines = [f"✅ Клиент: {who}"]
    before = change.before
    if before is None:
        lines.append("Карточка клиента создана, баланс ₩ 0.")
    elif before.telegram_id != after.telegram_id:
        lines.append(f"Раньше был: <code>{before.telegram_id}</code>. Баланс не изменён.")
    lines.append(
        "Открыть CRM может только этот аккаунт (кнопка в личке с ботом, сначала /start). "
        "Помощники в группе доступа к CRM не получают, но их заказы по фото принимаются."
    )
    return "\n".join(lines)


INTAKE_FAILED = "⚠️ Не получилось принять это фото. Отправьте его, пожалуйста, ещё раз."


def intake_accepted(order: Order, audience: Role) -> str:
    """Reply to the photo. `audience` is who can read it (see access.audience_for)."""
    view = order_view(order, audience)
    lines = [f"🆕 <b>Заказ {e(order.id)} принят</b>"]
    title = " ".join(part for part in (view["brand"], view["model"]) if part)
    lines.append(e(title) if title else "Модель уточнит администратор")
    sizes = size_text(view["size"], view.get("size_kr"))
    lines.append(f"Размер: {e(sizes)}" if sizes else "Размер: не указан")
    if view["client_comment"]:
        lines.append(f"💬 {e(view['client_comment'])}")
    if audience is Role.ADMIN:
        if view["source_url"]:
            lines.append(f"🔒 Ссылка: {e(view['source_url'])}")
        recognition = view.get("recognition") or {}
        if recognition.get("engine"):
            confidence = recognition.get("confidence") or 0
            lines.append(f"🤖 Gemini: уверенность {round(confidence * 100)}%")
        elif recognition.get("error"):
            lines.append(f"🤖 Без распознавания: {e(recognition['error'])}")
        lines.append(f"\nВыкуп: <code>/buy {e(order.id)} закупка цена</code>")
    return "\n".join(lines)


def _where(link: str | None) -> str:
    return f"\nСообщение: {e(link)}" if link else ""


def intake_not_an_order(sender: str, link: str | None) -> str:
    return (
        f"🤔 Фото от {e(sender)} не похоже на заказ — заказ не создан.{_where(link)}\n"
        "Если это заказ, ответьте на это фото в группе командой /add."
    )


def intake_questions(
    order: Order, questions: list[str], sender: str, caption: str | None, link: str | None
) -> str:
    """Private message to the admins about a new order that needs a look."""
    view = order_view(order, Role.ADMIN)
    title = " ".join(part for part in (view["brand"], view["model"]) if part)
    lines = [f"❓ <b>Заказ {e(order.id)}</b> — нужно проверить"]
    lines += [f"• {e(q)}" for q in questions]
    if title:
        lines.append(e(title))
    if size_text(view["size"], view.get("size_kr")):
        lines.append(f"Размер: {e(size_text(view['size'], view.get('size_kr')))}")
    if caption:
        short = caption if len(caption) <= 200 else caption[:200] + "…"
        lines.append(f"Подпись: «{e(short)}»")
    lines.append(f"Отправил: {e(sender)}{_where(link)}")
    lines.append("Исправить: CRM → заказ → «Изменить».")
    return "\n".join(lines)


def intake_failed_for_admin(sender: str, link: str | None, reason: str | None) -> str:
    why = e(reason) if reason else "не удалось скачать или обработать фото"
    return (
        f"⚠️ Фото от {e(sender)} не принято: {why}.{_where(link)}\n"
        "Попросите отправить его ещё раз или ответьте на него в группе командой /add."
    )


def group_added_for_admin(title: str, chat_id: int, sees_photos: bool) -> str:
    lines = [
        f"✅ Бот добавлен в группу «{e(title)}».",
        "В группу я ничего не пишу: заказы по фото принимаю молча, вопросы присылаю вам сюда.",
        f"ID группы: <code>{chat_id}</code>",
        "Чтобы бот работал только в ней, укажите на сервере "
        f"<code>ALLOWED_CHAT_IDS={chat_id}</code>.",
    ]
    if not sees_photos:
        lines.append(
            "\n⚠️ Бот не видит обычные сообщения группы (Privacy Mode). В @BotFather: "
            "/setprivacy → выберите бота → Disable, затем удалите бота из группы и добавьте "
            "снова. Или сделайте бота администратором группы."
        )
    return "\n".join(lines)


def group_left_for_admin(title: str, anonymous: bool) -> str:
    if anonymous:
        return (
            f"🚪 Меня добавили в группу «{e(title)}» анонимно, поэтому я вышел: не видно, "
            "что это вы. Выключите в группе «Анонимность» (Remain anonymous) у себя "
            "и добавьте меня снова."
        )
    return f"🚪 Меня добавил в группу «{e(title)}» не администратор CRM — я вышел."


ADMIN_HELP = """<b>Команды администратора</b>
/buy 5 140000 170000 — выкуп: закупка, цена клиенту (списывает баланс один раз)
/cancel 5 — отмена или возврат в любом статусе (возвращает списанное один раз, доставку — нет)
/rebuy 5 150000 185000 [ссылка] [причина] — перезаказ в другом магазине (разница по цене)
/status warehouse 5 7 12 — статус нескольких заказов (warehouse, cargo, delivered)
/delete 7 или /delete 1-5 — удалить ошибочные заказы отовсюду (с подтверждением; списанное вернётся)
/cargo TRACK123 5 10 18 — отправка: создаёт shipment, ставит статус «Отправлен»
/shipcost 1 95000 — стоимость доставки отправки #1 (списывается с баланса)
/order 5 — карточка заказа
/shipments, /shipment SHP-2026-001 — отправки
/balance, /history — баланс и история
/deposit 5000000 [комментарий] — пополнение
/adjust -15000 причина — корректировка (комментарий увидит клиент)
/profit 50000 [комментарий] — ваша доп. прибыль (клиент не видит, баланс не меняется)
/rate 1350 — курс KRW за 1 USD
/notify — уведомления в личку (выкл / мне / клиенту; важные / все)
/pin — PIN-код для Mini App; /pin off — сбросить забытый
/app — прислать приложение для телефона (APK)
/applogout — выйти из приложения CRM на всех телефонах
/add — ответом на фото: принять его как заказ
/setclient — ответом на сообщение клиента: указать, кто клиент
/setclient2 ID [имя] — второй человек клиента (тот же баланс и заказы); /setclient2 off — убрать
/server — сервер: память, диск, нагрузка процессора и сколько ещё приложений поместится
/pagefile ссылка — страница магазина файлом (как её видит сервер; для подключения нового магазина)
Фото в личку боту — бот спросит, какой это заказ (сверит размер со складом), или «➕ новый заказ»
/arrived или кнопка «📦 Пришло на склад»; фото с подписью «N5» — сразу проверка N5: размер, \
«На складе», отзыв на корейском
Ссылка на товар магазина в личку — черновик витрины («Витрина» → «Одобрение» в Mini App)
/whoami — ваш Telegram ID"""

CLIENT_HELP = """<b>Новый заказ</b> — фото товара, в подписи размер (и ссылка, если есть).

<b>Кнопка внизу</b>
📦 Получил посылку — отметить, что пришло

<b>Команды</b>
/balance — баланс в ₩ и $
/history — история баланса
/order 125 — карточка заказа
/shipments — отправки
/whoami — ваш Telegram ID"""
