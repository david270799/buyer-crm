from aiogram import Router

from crm.bot.handlers import (
    app_login,
    arrival,
    client_buttons,
    common,
    errors,
    fallback,
    finance,
    intake,
    orders,
    shipments,
    showcase,
    templates,
    topics,
)
from crm.config import Settings
from crm.services.container import Services


def build_router(services: Services, settings: Settings) -> Router:
    """Fresh router tree per Dispatcher (aiogram routers attach to one parent only)."""
    root = Router(name="root")
    # Order matters: the fallback must stay last.
    root.include_routers(
        app_login.build(),  # /start applogin_… before the plain /start
        common.build(),
        topics.build(services),  # /topic in the admin's group
        client_buttons.build(),  # «💰 Баланс» / «📦 Получил посылку»
        orders.build(),
        shipments.build(),
        finance.build(),
        templates.build(services),  # «🔁 Из прошлого заказа» under order questions
        arrival.build(services, settings),  # before the intake: «N5» photos are arrivals
        # Before the intake too: screenshots in the «Витрина» topic are not orders.
        showcase.build(services, settings),  # a shop link from the admin → draft
        intake.build(services, settings),
        fallback.build(),
    )
    root.errors.register(errors.on_error)
    return root
