"""«В долг» to the cargo company (the owner, 27.12.2026)."""

import pytest
from conftest import ADMIN_TG, CLIENT_TG, balance, seed_order
from fastapi.testclient import TestClient

from crm.api.app import ApiConfig, create_app
from crm.api.telegram_auth import make_init_data
from crm.domain.enums import Role
from crm.domain.errors import PermissionDeniedError
from crm.domain.views import shipment_view
from crm.services.container import build_services
from crm.services.shipment_service import ShipmentDetails, ShipmentUpdate

pytestmark = pytest.mark.usefixtures("client_doc")
TOKEN = "123456:TEST-token"


def ship(services, db, admin, order, code, **details):
    seed_order(db, order, status="bought", charged_amount_krw=1000)
    return services.shipments.ship_orders(admin, [order], code, ShipmentDetails(**details)).shipment


def test_debt_adds_up_is_paid_once_and_leaves_the_client_alone(db, services, admin):
    first = ship(services, db, admin, "N1", "KR1", shipping_cost_krw=30_000, cargo_credit=True)
    second = ship(
        services,
        db,
        admin,
        "N2",
        "KR2",
        shipping_cost_krw=20_000,
        cargo_credit=True,
        cargo_debt_krw=25_000,
    )
    ship(services, db, admin, "N3", "KR3", shipping_cost_krw=10_000)  # paid at once
    owed = services.shipments.cargo_debts(admin)
    assert [(s.id, s.cargo_owed_krw) for s in owed] == [(first.id, 30_000), (second.id, 25_000)]

    before = balance(db)
    assert services.shipments.pay_cargo_debts(admin, [first.id]) == [first.id]
    assert services.shipments.pay_cargo_debts(admin, [first.id]) == []  # a repeat changes nothing
    assert [s.id for s in services.shipments.cargo_debts(admin)] == [second.id]
    assert balance(db) == before


def test_client_is_charged_the_same_with_or_without_the_debt(db, services, admin):
    start = balance(db)
    ship(services, db, admin, "N1", "KR1", shipping_cost_krw=30_000, cargo_credit=True)
    middle = balance(db)
    ship(services, db, admin, "N2", "KR2", shipping_cost_krw=30_000)
    assert start - middle == middle - balance(db) == 30_000


def test_mark_and_unmark_by_editing(db, services, admin):
    shipment = ship(services, db, admin, "N1", "KR1", shipping_cost_krw=30_000)
    edit = services.shipments.update_shipment
    assert edit(admin, shipment.id, ShipmentUpdate(cargo_credit=True)).shipment.cargo_owed
    services.shipments.pay_cargo_debts(admin, [shipment.id])
    # Other edits do not bring a paid debt back; marking it again does.
    assert not edit(admin, shipment.id, ShipmentUpdate(box_number="7")).shipment.cargo_owed
    assert edit(admin, shipment.id, ShipmentUpdate(cargo_credit=True)).shipment.cargo_owed
    assert not edit(admin, shipment.id, ShipmentUpdate(cargo_credit=False)).shipment.cargo_owed


def test_orders_added_to_a_paid_shipment_do_not_reopen_the_debt(db, services, admin):
    shipment = ship(services, db, admin, "N1", "KR1", shipping_cost_krw=30_000, cargo_credit=True)
    services.shipments.pay_cargo_debts(admin, [shipment.id])
    ship(services, db, admin, "N2", "KR1")
    assert services.shipments.cargo_debts(admin) == []


def test_the_client_never_sees_the_debt(db, services, admin, client_actor):
    shipment = ship(services, db, admin, "N1", "KR1", shipping_cost_krw=30_000, cargo_credit=True)
    assert not [k for k in shipment_view(shipment, Role.CLIENT) if k.startswith("cargo")]
    with pytest.raises(PermissionDeniedError):
        services.shipments.cargo_debts(client_actor)
    with pytest.raises(PermissionDeniedError):
        services.shipments.pay_cargo_debts(client_actor, [shipment.id])


def test_over_http(db, clock):
    services = build_services(db, frozenset({ADMIN_TG}), clock)
    client = TestClient(create_app(services, ApiConfig(bot_token=TOKEN)))
    seed_order(db, "N1", status="bought", charged_amount_krw=1000)

    def call(method, path, who=ADMIN_TG, **kw):
        headers = {"Authorization": f"tma {make_init_data(who, TOKEN)}"}
        return client.request(method, path, headers=headers, **kw)

    body = {"order_ids": ["N1"], "shipping_cost_krw": 30_000, "cargo_credit": True}
    made = call("POST", "/api/shipments", json=body).json()["shipment"]
    debt = call("GET", "/api/cargo-debt").json()
    assert debt["total_krw"] == 30_000 and [s["id"] for s in debt["items"]] == [made["id"]]
    assert call("GET", "/api/cargo-debt", who=CLIENT_TG).status_code == 403
    seen = call("GET", f"/api/shipments/{made['id']}", who=CLIENT_TG).json()["shipment"]
    assert not [k for k in seen if k.startswith("cargo")]
    ids = {"shipment_ids": [made["id"]]}
    assert call("POST", "/api/cargo-debt/paid", who=CLIENT_TG, json=ids).status_code == 403
    assert call("POST", "/api/cargo-debt/paid", json=ids).json() == {"paid": [made["id"]]}
    assert call("GET", "/api/cargo-debt").json() == {"total_krw": 0, "items": []}
