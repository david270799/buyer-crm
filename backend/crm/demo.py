"""Demo data for `python -m crm.bot --demo` and `python -m crm.server --demo`.

Everything lives in memory: the real database is not touched and every restart starts
over. The history is produced by the real services (deposit, /buy, statuses,
shipments with shipping charges, a cancellation), so the demo also exercises
the actual business rules. Dates are spread over the last three weeks.
"""

import io
import logging
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from PIL import Image, ImageDraw, ImageFont

from crm.domain.enums import OrderStatus, Role
from crm.services.common import Actor
from crm.services.container import build_services
from crm.services.image_service import ORDER_PHOTOS_FOLDER
from crm.services.intake_service import IncomingOrder
from crm.services.order_service import OrderUpdate
from crm.services.recognition import Recognition
from crm.services.shipment_service import ShipmentDetails
from crm.storage.blobs import BlobStorage
from crm.storage.memory import InMemoryDatabase

logger = logging.getLogger(__name__)

DEMO_BALANCE = 0
DEMO_DEPOSIT = 8_000_000
DEMO_GROUP_ID = -1001000000001

# id, brand, model, size, purchase, client price, tint
_ORDERS = [
    ("N1", "Maison Kitsuné", "Fox Head Tee", "M", 62_000, 79_000, (214, 204, 190)),
    ("N2", "New Balance", "990v6", "275", 210_000, 245_000, (196, 198, 196)),
    ("N3", "Adidas", "Samba OG", "255", 118_000, 139_000, (206, 200, 186)),
    ("N4", "Stone Island", "Soft Shell-R", "L", 480_000, 540_000, (180, 188, 176)),
    ("N5", "Arc'teryx", "Beta LT", "M", 520_000, 590_000, (168, 180, 190)),
    ("N6", "Nike", "Air Max 95", "270", 189_000, 219_000, (200, 196, 204)),
    ("N7", "Salomon", "XT-6", "265", 205_000, 239_000, (190, 196, 184)),
    ("N8", "Asics", "Gel-Kayano 14", "270", None, None, (204, 194, 184)),
    ("N9", "Nike", "Dunk Low Panda", "260", None, None, (188, 188, 192)),
]


class _DemoClock:
    """Starts three weeks ago; `advance` moves time between demo steps."""

    def __init__(self) -> None:
        self.current = datetime.now(timezone.utc) - timedelta(days=21)

    def now(self) -> datetime:
        self.current += timedelta(minutes=3)
        return self.current

    def advance(self, **delta: float) -> None:
        self.current += timedelta(**delta)


def _placeholder(brand: str, model: str, tint: tuple[int, int, int]) -> bytes:
    """A calm product placeholder: soft gradient with the brand and model."""
    size = 1200
    image = Image.new("RGB", (size, size), tint)
    draw = ImageDraw.Draw(image)
    top = tuple(min(255, c + 30) for c in tint)
    for y in range(size):
        t = y / size
        draw.line(
            [(0, y), (size, y)],
            fill=tuple(int(a + (b - a) * t) for a, b in zip(top, tint, strict=True)),
        )
    ink = tuple(max(0, c - 120) for c in tint)
    draw.rounded_rectangle((210, 330, 990, 870), radius=60, outline=ink, width=6)
    brand_font = ImageFont.load_default(size=96)
    model_font = ImageFont.load_default(size=54)
    for text, font, y in ((brand.upper(), brand_font, 520), (model, model_font, 650)):
        width = draw.textlength(text, font=font)
        draw.text(((size - width) / 2, y), text, fill=ink, font=font)
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=92)
    return buffer.getvalue()


def _shop_screenshot(brand: str, model: str) -> bytes:
    """A wide "shop screenshot": the intake turns it into a square with white margins."""
    image = Image.open(io.BytesIO(_placeholder(brand, model, (200, 204, 210)))).resize((1200, 1200))
    wide = Image.new("RGB", (1600, 900), (246, 246, 244))
    wide.paste(image.resize((820, 820)), (40, 40))
    draw = ImageDraw.Draw(wide)
    font = ImageFont.load_default(size=44)
    for i, line in enumerate((brand, model, "KRW 229,000", "Size: 270")):
        draw.text((920, 120 + i * 90), line, fill=(40, 40, 44), font=font)
    buffer = io.BytesIO()
    wide.save(buffer, format="JPEG", quality=90)
    return buffer.getvalue()


def create_demo_database(
    client_telegram_id: int | None, blob_storage: BlobStorage | None = None
) -> InMemoryDatabase:
    db = InMemoryDatabase()
    clock = _DemoClock()
    db.seed(
        "client_info",
        "main_client",
        {"telegram_id": client_telegram_id, "name": "Демо-клиент", "balance": DEMO_BALANCE},
    )
    services = build_services(db, frozenset(), clock, blob_storage=blob_storage)
    admin = Actor.system()
    services.finance.set_rate(admin, Decimal(1350))

    for order_id, brand, model, size, _, _, tint in _ORDERS:
        photo = {}
        if services.images is not None:
            stored = services.images.store(admin, _placeholder(brand, model, tint), folder="demo")
            photo = {"photo_url": stored.photo_url, "thumbnail_url": stored.thumbnail_url}
        db.seed(
            "orders",
            order_id,
            {
                "order_id": order_id,
                "status": OrderStatus.NEW.value,
                "brand": brand,
                "model": model,
                "size": size,
                "purchase_price": None,
                "client_price": None,
                "profit": None,
                "charged_amount_krw": 0,
                "cargo_code": None,
                "shipment_id": None,
                "attention_required": False,
                "created_at": clock.now(),
                **photo,
            },
        )

    clock.advance(days=1)
    services.finance.deposit(admin, DEMO_DEPOSIT, "Перевод от клиента")
    shops = iter(("Musinsa", "Nike", "KREAM", "29CM", "SSG.com", "Coupang", "Naver", "G-Market"))
    for order_id, _brand, _model, _size, purchase, price, _tint in _ORDERS:
        if purchase is not None and price is not None:
            clock.advance(hours=7)
            services.orders.buy(admin, order_id, purchase, price, shop=next(shops, None))

    clock.advance(days=1)
    services.orders.rebuy(
        admin,
        "N7",
        212_000,
        249_000,
        source_url="https://store.example.kr/salomon-xt6",
        shop="Lotte Home Shopping",
        reason="В первом магазине закончился размер 265 — выкупили в другом магазине.",
    )

    clock.advance(days=1)
    services.orders.cancel(admin, "N1")
    services.orders.set_status(admin, ["N2", "N3", "N4", "N5"], OrderStatus.WAREHOUSE)

    clock.advance(days=3)
    first = services.shipments.ship_orders(
        admin,
        ["N2", "N3"],
        "KR100200300",
        ShipmentDetails(box_number="B-1", weight_kg=4.2, shipping_cost_krw=48_000),
    )
    clock.advance(days=6)
    services.orders.set_status(admin, ["N2", "N3"], OrderStatus.DELIVERED)
    assert first.shipment is not None

    clock.advance(days=2)
    # N7 stays «Выкуплен»: it shows as «не пришёл на склад» (4+ days).
    services.orders.set_status(admin, ["N6"], OrderStatus.WAREHOUSE)
    # What «Пришло на склад» leaves on an order (Gemini is not used in the demo).
    n6 = db.get("orders", "N6") or {}
    db.run_transaction(
        lambda tx: tx.update(
            "orders",
            "N6",
            {
                "arrival_photo_url": n6.get("photo_url"),
                "arrival_thumbnail_url": n6.get("thumbnail_url"),
                "arrival_check": {
                    "status": "mismatch",
                    "size_seen": "M",
                    "ordered_size": n6.get("size"),
                    "note": None,
                    "error": None,
                    "at": clock.now(),
                },
                "review_ko": "디자인이 고급스럽고 마감이 깔끔해요. 배송도 빨라서 만족스럽습니다.",
                "arrival_photos": [
                    {"photo_url": n6.get("photo_url"), "thumbnail_url": n6.get("thumbnail_url")}
                ],
            },
        )
    )
    services.shipments.ship_orders(
        admin,
        ["N4", "N5"],
        "KR100200417",
        ShipmentDetails(
            box_number="B-2",
            weight_kg=6.8,
            shipping_cost_krw=71_000,
            comment="Две куртки, коробка усилена",
        ),
    )
    clock.advance(days=1)
    services.orders.update_details(
        admin,
        "N9",
        OrderUpdate(
            attention_required=True,
            client_comment="Размер 260 закончился, есть 265 — подойдёт?",
            internal_comment="Продавец обещал ответ до пятницы",
        ),
    )
    services.orders.update_details(admin, "N8", OrderUpdate(client_comment="Ищем по лучшей цене"))

    # An order that came in as a photo in the group, recognised by Gemini.
    clock.advance(hours=5)
    sender = Actor.telegram(client_telegram_id, Role.CLIENT) if client_telegram_id else admin
    photo = None
    if services.images is not None:
        screenshot = _shop_screenshot("New Balance", "2002R Rain Cloud")
        photo = services.images.store(sender, screenshot, folder=ORDER_PHOTOS_FOLDER)
    caption = "270 https://store.example.kr/nb-2002r-rain-cloud"
    services.intake.accept(
        sender,
        IncomingOrder(
            chat_id=DEMO_GROUP_ID,
            message_id=4021,
            caption=caption,
            photo=photo,
            recognition=Recognition(
                brand="New Balance",
                model="2002R 'Protection Pack Rain Cloud'",
                category="кроссовки",
                size="270",
                link="https://store.example.kr/nb-2002r-rain-cloud",
                confidence=0.91,
                engine="gemini-3.5-flash-lite (демо)",
            ),
        ),
    )
    logger.info("Demo data ready: %s orders", len(_ORDERS) + 1)

    def _demo_sizes(item_id: str, sizes: list[tuple[str, int]]) -> list[dict]:
        rows = [{"name": n, "stock": c, "available": c > 0} for n, c in sizes]
        if item_id != "sc_demo2":
            return rows
        # Colour first, then size (like Hmall jackets): two colours.
        black = [{**r, "color": "BLACK"} for r in rows]
        navy = [{**r, "color": "NAVY", "stock": 4, "available": True} for r in rows[:2]]
        return black + navy + [{**rows[2], "color": "NAVY", "stock": 0, "available": False}]

    # «Витрина» (test mode): two published cards and a draft, no network needed.
    showcase = [
        (
            "sc_demo1",
            "N6",
            "published",
            "Musinsa",
            199_000,
            239_000,
            20_000,
            [("260", 2), ("265", 0), ("270", 5), ("280", 1)],
            "shoes",
        ),
        (
            "sc_demo2",
            "N4",
            "published",
            "Hmall",
            489_000,
            None,
            40_000,
            [("S", 0), ("M", 3), ("L", 9), ("XL", 2)],
            "clothes",
        ),
        (
            "sc_demo3",
            "N3",
            "draft",
            "29CM",
            129_000,
            149_000,
            0,
            [("240", 4), ("250", 0), ("260", 7)],
            "shoes",
        ),
    ]
    for item_id, order_id, status, shop, price, official, markup, sizes, category in showcase:
        order = db.get("orders", order_id) or {}
        now = clock.now()
        # The first card shows several photos (swipe + «Скачать все фото»).
        extra = ["N1", "N2"] if item_id == "sc_demo1" else []
        photos = [
            {"photo_url": o.get("photo_url"), "thumbnail_url": o.get("thumbnail_url")}
            for o in [order, *(db.get("orders", n) or {} for n in extra)]
            if o.get("photo_url")
        ]
        db.seed(
            "showcase",
            item_id,
            {
                "url": f"https://shop.example.kr/{item_id}",
                "status": status,
                "shop": shop,
                "brand": order.get("brand"),
                "model": order.get("model"),
                "category": category,
                "photo_url": order.get("photo_url"),
                "thumbnail_url": order.get("thumbnail_url"),
                "photos": photos,
                "shop_price_krw": price,
                "official_price_krw": official,
                "markup_type": "krw",
                "markup_value": markup,
                "sizes": _demo_sizes(item_id, sizes),
                "refreshed_at": now,
                "created_at": now,
                "updated_at": now,
                "published_at": now if status == "published" else None,
            },
        )
    # A draft made from a shop screenshot (01.11.2026): sizes still to type in.
    jacket = db.get("orders", "N5") or {}
    now = clock.now()
    db.seed(
        "showcase",
        "sc_demo4",
        {
            "url": "",
            "status": "draft",
            "source": "screenshot",
            "code": "NJ3BS51A",
            "brand": "The North Face",
            "model": "Men's Hailstone Jacket Black",
            "category": "clothes",
            "photo_url": jacket.get("photo_url"),
            "thumbnail_url": jacket.get("thumbnail_url"),
            "photos": [
                {"photo_url": jacket.get("photo_url"), "thumbnail_url": jacket.get("thumbnail_url")}
            ]
            if jacket.get("photo_url")
            else [],
            "shop_price_krw": 158_840,
            "client_price_override": 158_840,
            "official_price_krw": 209_000,
            "markup_type": "krw",
            "markup_value": 0,
            "sizes": [],
            "note": "размеры впишите сами",
            "refreshed_at": now,
            "created_at": now,
            "updated_at": now,
        },
    )
    return db
