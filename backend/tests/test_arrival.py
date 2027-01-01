import pytest
from conftest import START_BALANCE, balance, seed_order

from crm.domain.errors import ConflictError, PermissionDeniedError
from crm.services.arrival import MATCH, MISMATCH, SKIPPED, UNCLEAR, ArrivalService
from crm.services.order_service import OrderUpdate
from crm.services.recognition import RecognitionError

pytestmark = pytest.mark.usefixtures("client_doc")


class FakeChecker:
    def __init__(self, answer=None, error=None):
        self.answer = answer or {}
        self.error = error
        self.calls = []

    def check_arrival(self, image, *, item, sizes, review_style, avoid):
        self.calls.append((item, sizes, review_style, avoid))
        if self.error:
            raise RecognitionError(self.error)
        return {"confidence": 0.9, "note": None, "review_ko": "디자인이 예뻐요", **self.answer}


def make(db, services, clock, checker):
    from crm.repositories import OrderRepository

    return ArrivalService(
        db, clock, OrderRepository(), services.orders, services.orders._auditor, checker
    )


def bought(db, services, admin, size="270", **extra):
    seed_order(db, "N5", size=size, **extra)
    services.orders.buy(admin, "5", 100_000, 150_000, shop="Musinsa")


def test_same_size_moves_to_warehouse_and_saves_review(db, services, admin, clock):
    bought(db, services, admin)
    checker = FakeChecker({"size_seen": "270", "matches": True})
    result = make(db, services, clock, checker).record(
        admin, "N5", b"img", "/media/a.webp", "/media/a_t.webp"
    )

    assert result.status == MATCH and result.moved_to_warehouse
    order = db.get("orders", "N5")
    assert order["status"] == "warehouse"
    assert order["arrival_photo_url"] == "/media/a.webp"
    assert order["arrival_check"]["status"] == MATCH
    assert order["review_ko"] == "디자인이 예뻐요"
    assert balance(db) == START_BALANCE - 150_000  # no money moved by the arrival


def test_more_photos_are_saved_for_the_client_but_not_checked(db, services, admin, clock):
    bought(db, services, admin)
    checker = FakeChecker({"size_seen": "270", "matches": True})
    service = make(db, services, clock, checker)
    extra = [
        {"photo_url": "/media/b.webp", "thumbnail_url": "/media/b_t.webp"},
        {"photo_url": "/media/a.webp", "thumbnail_url": None},  # the main one again
        {"photo_url": "/media/c.webp", "thumbnail_url": None},
    ]
    service.record(admin, "N5", b"img", "/media/a.webp", None, extra)

    order = db.get("orders", "N5")
    assert len(checker.calls) == 1  # Gemini sees only the first photo
    assert order["arrival_photo_url"] == "/media/a.webp"
    assert [p["photo_url"] for p in order["arrival_photos"]] == ["/media/b.webp", "/media/c.webp"]


def test_other_size_is_a_mismatch(db, services, admin, clock):
    bought(db, services, admin)
    checker = FakeChecker({"size_seen": "265", "matches": False})
    result = make(db, services, clock, checker).record(admin, "5", b"img", None, None)
    assert result.status == MISMATCH and result.size_seen == "265"


def test_unsure_answer_is_unclear(db, services, admin, clock):
    bought(db, services, admin)
    checker = FakeChecker({"size_seen": "265", "matches": False, "confidence": 0.3})
    assert make(db, services, clock, checker).record(admin, "5", b"i", None, None).status == UNCLEAR


def test_watches_only_save_the_photo(db, services, admin, clock):
    bought(db, services, admin, size=None)
    services.orders.update_details(admin, "5", OrderUpdate(category="watch"))
    checker = FakeChecker({"size_seen": None})
    result = make(db, services, clock, checker).record(admin, "5", b"i", "/media/w.webp", None)
    assert result.status == SKIPPED and result.review_ko is None and result.error is None
    assert checker.calls == []  # Gemini is not asked at all
    order = db.get("orders", "N5")
    assert order["status"] == "warehouse" and order["arrival_photo_url"] == "/media/w.webp"


def test_korean_size_counts_as_the_same_size(db, services, admin, clock):
    bought(db, services, admin, size="L")
    services.orders.update_details(admin, "5", OrderUpdate(size_kr="100"))
    checker = FakeChecker({"size_seen": "100", "matches": None, "confidence": 0.4})
    result = make(db, services, clock, checker).record(admin, "5", b"i", None, None)
    assert result.status == MATCH
    item, sizes, style, avoid = checker.calls[0]
    assert sizes == ["L", "100"] and "размер L / 100" in item
    assert "focus on" in style and avoid == []


def test_previous_reviews_are_passed_to_avoid_repeats(db, services, admin, clock):
    bought(db, services, admin)
    service = make(db, services, clock, FakeChecker({"size_seen": "270"}))
    service.record(admin, "5", b"i", None, None)
    seed_order(db, "N6", size="260")
    services.orders.buy(admin, "6", 1, 2)
    checker = FakeChecker({"size_seen": "260"})
    make(db, services, clock, checker).record(admin, "6", b"i", None, None)
    assert checker.calls[0][3] == ["디자인이 예뻐요"]


def test_review_style_varies():
    import random

    from crm.services.arrival import review_style

    styles = {review_style(random.Random(seed)) for seed in range(20)}
    assert len(styles) > 10


def test_gemini_failure_still_records_the_arrival(db, services, admin, clock):
    bought(db, services, admin)
    result = make(db, services, clock, FakeChecker(error="сеть")).record(
        admin, "5", b"i", None, None
    )
    assert result.status == SKIPPED and result.error == "сеть" and result.moved_to_warehouse


def test_rules(db, services, admin, client_actor, clock):
    seed_order(db, "N5")  # «Новый»
    service = make(db, services, clock, FakeChecker())
    with pytest.raises(ConflictError):
        service.record(admin, "5", b"i", None, None)
    with pytest.raises(PermissionDeniedError):
        service.record(client_actor, "5", b"i", None, None)


def test_waiting_lists_bought_orders(db, services, admin, clock):
    bought(db, services, admin)
    seed_order(db, "N6")
    assert [o.id for o in make(db, services, clock, None).waiting(admin)] == ["N5"]


def test_shoe_length_decides_not_the_eu_size():
    """The owner (05.11.2026): ordered «42.5 · KR 275», the box said «cm 27.5»;
    Gemini went by 42.5 → 27.0 cm and called it the wrong size."""
    from crm.domain.models import Order
    from crm.services.arrival import MATCH, MISMATCH, _mm, _note, judge

    order = Order.from_doc("N99", {"status": "bought", "size": "42.5", "size_kr": "275"})
    wrong = {"size_seen": "27.5", "matches": False, "confidence": 0.95}
    assert judge(order, wrong) == MATCH
    assert judge(order, {**wrong, "size_seen": "CM 27.5"}) == MATCH
    assert judge(order, {**wrong, "size_seen": "CM 28", "matches": True}) == MISMATCH
    assert judge(order, {**wrong, "size_seen": "270mm", "matches": True}) == MISMATCH
    assert _note(MATCH, "Привезли другой размер (27.5 см вместо 27.0 см)") is None
    assert _note(MATCH, "Другой цвет") == "Другой цвет"
    assert (_mm("42"), _mm("95"), _mm("100"), _mm("9.5")) == (None, None, None, None)


def test_warehouse_photos_are_deleted_and_added_by_hand(db, services, admin, client_actor):
    """The owner (06.12.2026): photos of another item sent by mistake."""
    from crm.domain.errors import PermissionDeniedError, ValidationError

    a = {"photo_url": "/media/orders/a.webp", "thumbnail_url": "/media/orders/a_t.webp"}
    b = {"photo_url": "/media/orders/b.webp", "thumbnail_url": "/media/orders/b_t.webp"}
    c = {"photo_url": "/media/orders/c.webp", "thumbnail_url": "/media/orders/c_t.webp"}
    seed_order(
        db,
        "N5",
        status="warehouse",
        arrival_photo_url=a["photo_url"],
        arrival_thumbnail_url=a["thumbnail_url"],
        arrival_photos=[b],
        arrival_check={"status": "match"},
        review_ko="좋아요",
    )
    arrival = services.arrival
    order = arrival.set_photos(admin, "N5", [a, c])  # b deleted, c added: the check stays
    assert order.arrival_photo_url == a["photo_url"] and order.arrival_photos == [c]
    assert order.arrival_check == {"status": "match"} and order.status.value == "warehouse"
    order = arrival.set_photos(admin, "N5", [c])  # the checked photo deleted
    assert order.arrival_photo_url == c["photo_url"] and order.arrival_photos == []
    assert order.arrival_check is None and order.review_ko is None
    order = arrival.set_photos(admin, "N5", [])
    assert order.arrival_photo_url is None and order.status.value == "warehouse"
    with pytest.raises(ValidationError):
        arrival.set_photos(admin, "N5", [{"photo_url": "javascript:alert(1)"}])
    with pytest.raises(PermissionDeniedError):
        arrival.set_photos(client_actor, "N5", [a])
