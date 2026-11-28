"""One spelling per brand (the owner, 28.11.2026): «nike», «NIKE» and «Nike»
are the same brand and are saved the same way, so lists and the search by
brand («Из прошлого заказа») stay tidy.

The spelling already used most in the orders wins (so «New Balance»,
«Arc'teryx», «MLB», «KREAM» stay as the owner writes them). A brand never
seen before is kept as typed, except all lower case («nike» → «Nike»).
Models are never touched: «SB», «LTR», «2002R» must stay as they are.
"""

from collections import Counter

from crm.storage import Database

ORDERS = "orders"


def _fold(text: str) -> str:
    return " ".join(text.casefold().split())


def known_spellings(db: Database) -> dict[str, str]:
    """folded brand → its most used spelling in the orders."""
    counts: dict[str, Counter[str]] = {}
    for _, doc in db.scan(ORDERS):
        brand = doc.get("brand")
        if isinstance(brand, str) and brand.strip():
            spelled = " ".join(brand.split())
            counts.setdefault(_fold(spelled), Counter())[spelled] += 1
    return {key: c.most_common(1)[0][0] for key, c in counts.items()}


def canonical_brand(brand: str | None, known: dict[str, str]) -> str | None:
    if brand is None:
        return None
    spelled = " ".join(brand.split())
    if not spelled:
        return brand
    same = known.get(_fold(spelled))
    if same and same != spelled and not same.islower():
        return same
    if spelled.islower():
        return " ".join(word[:1].upper() + word[1:] for word in spelled.split())
    return spelled
