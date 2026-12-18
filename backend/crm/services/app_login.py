"""Sign-in for the Android app (the owner, 18.12.2026: «вход через бота»).

Outside Telegram there is no signed initData, so the app signs in once:

1. The app asks for a login (`start`): it gets a secret `nonce` (only it
   knows it), a public `login_id` for the bot link and a 4-digit `code`.
2. The admin opens `t.me/<bot>?start=applogin_<login_id>`; the bot shows the
   code and «Разрешить» / «Отклонить». Only an ADMIN can approve.
3. The app polls with its nonce and, once approved, gets a long token — once.

Pending logins live in memory (one process; nothing to keep after a restart,
and nobody can fill the database through the public endpoint). Sessions are
stored as SHA-256 of the token (`app_sessions/{hash}`): a copy of the database
does not let anyone in. `/applogout` in the bot or «Выйти» in the app ends them.
"""

import hashlib
import secrets
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta

from crm.domain.errors import ConflictError, NotFoundError
from crm.services.common import Actor, Auditor, Clock, require_admin
from crm.storage import Database, Transaction

SESSIONS = "app_sessions"
LOGIN_TTL = timedelta(minutes=10)
MAX_PENDING = 20
# `last_used_at` is refreshed at most this often (each refresh is a disk write).
TOUCH_EVERY = timedelta(hours=6)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@dataclass
class _Login:
    login_id: str
    nonce_hash: str
    code: str
    created_at: datetime
    status: str = "pending"  # pending → approved → taken | rejected
    token: str | None = None
    user_id: int | None = None


@dataclass(frozen=True)
class LoginStart:
    login_id: str
    nonce: str
    code: str


@dataclass(frozen=True)
class LoginInfo:
    login_id: str
    code: str
    status: str


class AppLoginService:
    def __init__(self, db: Database, clock: Clock, auditor: Auditor):
        self._db = db
        self._clock = clock
        self._auditor = auditor
        self._lock = threading.Lock()
        self._logins: dict[str, _Login] = {}

    # --- the app (no sign-in yet) -------------------------------------------

    def start(self) -> LoginStart:
        now = self._clock.now()
        with self._lock:
            self._prune(now)
            pending = sum(1 for x in self._logins.values() if x.status == "pending")
            if pending >= MAX_PENDING:
                raise ConflictError("Слишком много попыток входа. Подождите несколько минут.")
            nonce = secrets.token_urlsafe(32)
            login = _Login(
                login_id=secrets.token_hex(8),
                nonce_hash=token_hash(nonce),
                code=f"{secrets.randbelow(10000):04d}",
                created_at=now,
            )
            self._logins[login.login_id] = login
        return LoginStart(login_id=login.login_id, nonce=nonce, code=login.code)

    def poll(self, nonce: str) -> tuple[str, str | None]:
        """("pending" | "approved" | "rejected" | "expired", token once approved)."""
        wanted = token_hash(nonce)
        with self._lock:
            self._prune(self._clock.now())
            login = next((x for x in self._logins.values() if x.nonce_hash == wanted), None)
            if login is None:
                return "expired", None
            if login.status == "approved" and login.token:
                token, login.token, login.status = login.token, None, "taken"
                del self._logins[login.login_id]
                return "approved", token
            return login.status, None

    # --- the bot (admin) ----------------------------------------------------

    def info(self, actor: Actor, login_id: str) -> LoginInfo:
        require_admin(actor)
        with self._lock:
            self._prune(self._clock.now())
            login = self._logins.get(login_id)
            if login is None:
                raise NotFoundError("Запрос на вход устарел. Нажмите «Войти» в приложении ещё раз.")
            return LoginInfo(login.login_id, login.code, login.status)

    def approve(self, actor: Actor, login_id: str, user_id: int) -> None:
        require_admin(actor)
        now = self._clock.now()
        with self._lock:
            self._prune(now)
            login = self._logins.get(login_id)
            if login is None:
                raise NotFoundError("Запрос на вход устарел. Нажмите «Войти» в приложении ещё раз.")
            if login.status != "pending":
                raise ConflictError("На этот запрос уже ответили.")
            token = secrets.token_urlsafe(32)
            doc_id = token_hash(token)

            def fn(tx: Transaction) -> None:
                tx.create(
                    SESSIONS,
                    doc_id,
                    {"telegram_id": user_id, "created_at": now, "last_used_at": now},
                )
                self._auditor.record(
                    tx,
                    actor,
                    now,
                    action="app.login_approved",
                    entity_type="app_session",
                    entity_id=doc_id[:12],
                    before=None,
                    after={"telegram_id": user_id},
                )

            self._db.run_transaction(fn)
            login.status, login.token, login.user_id = "approved", token, user_id

    def reject(self, actor: Actor, login_id: str) -> None:
        require_admin(actor)
        with self._lock:
            login = self._logins.get(login_id)
            if login is not None and login.status == "pending":
                login.status = "rejected"

    def logout_all(self, actor: Actor) -> int:
        """Ends every app session (lost phone)."""
        require_admin(actor)
        now = self._clock.now()
        ids = self._db.list_ids(SESSIONS)

        def fn(tx: Transaction) -> None:
            for doc_id in ids:
                tx.delete(SESSIONS, doc_id)
            self._auditor.record(
                tx,
                actor,
                now,
                action="app.logout_all",
                entity_type="app_session",
                entity_id="*",
                before={"sessions": len(ids)},
                after=None,
            )

        if ids:
            self._db.run_transaction(fn)
        return len(ids)

    # --- every API request from the app -------------------------------------

    def resolve(self, token: str) -> int | None:
        """The Telegram ID behind a token, or None."""
        if not token or len(token) > 200:
            return None
        doc_id = token_hash(token)
        doc = self._db.get(SESSIONS, doc_id)
        if not doc or not isinstance(doc.get("telegram_id"), int):
            return None
        now = self._clock.now()
        last = doc.get("last_used_at")
        if not isinstance(last, datetime) or now - last > TOUCH_EVERY:
            try:
                self._db.run_transaction(
                    lambda tx: tx.update(SESSIONS, doc_id, {"last_used_at": now})
                )
            except Exception:  # the session was just ended — it still answers below
                pass
        return doc["telegram_id"]

    def logout(self, actor: Actor, token: str) -> None:
        """«Выйти» in the app: ends this one session."""
        now = self._clock.now()
        doc_id = token_hash(token)

        def fn(tx: Transaction) -> None:
            if tx.get(SESSIONS, doc_id) is None:
                return
            tx.delete(SESSIONS, doc_id)
            self._auditor.record(
                tx,
                actor,
                now,
                action="app.logout",
                entity_type="app_session",
                entity_id=doc_id[:12],
                before=None,
                after=None,
            )

        self._db.run_transaction(fn)

    def _prune(self, now: datetime) -> None:
        for key in [k for k, x in self._logins.items() if now - x.created_at > LOGIN_TTL]:
            del self._logins[key]
