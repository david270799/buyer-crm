"""One spelling per brand (the owner, 28.11.2026)."""

from conftest import seed_order

from crm.services.brands import canonical_brand, known_spellings
from crm.services.order_service import NewOrder, OrderUpdate


def test_canonical_brand_rules():
    known = {"nike": "Nike", "new balance": "New Balance", "mlb": "MLB"}
    assert canonical_brand("nike", known) == "Nike"
    assert canonical_brand("NIKE", known) == "Nike"
    assert canonical_brand("new  balance", known) == "New Balance"
    assert canonical_brand("mlb", known) == "MLB"
    assert canonical_brand("salomon", known) == "Salomon"  # new and all lower case
    assert canonical_brand("ASICS", known) == "ASICS"  # new: kept as typed
    assert canonical_brand(None, known) is None


def test_orders_take_the_spelling_already_used(db, services, admin):
    seed_order(db, "N1", brand="Nike")
    seed_order(db, "N2", brand="Nike")
    seed_order(db, "N3", brand="nike")
    assert known_spellings(db)["nike"] == "Nike"
    order = services.orders.create_order(admin, NewOrder(brand="NIKE", model="Dunk Low SB"))
    assert (order.brand, order.model) == ("Nike", "Dunk Low SB")  # the model untouched
    edited = services.orders.update_details(admin, "N3", OrderUpdate(brand="nike"))
    assert edited.brand == "Nike"
