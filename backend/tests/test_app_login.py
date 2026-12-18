"""«Вход через бота» for the Android app (18.12.2026)."""

from datetime import timedelta

import pytest
from conftest import ADMIN_TG, CLIENT_TG
from fastapi.testclient import TestClient

from crm.api.app import ApiConfig, create_app
from crm.domain.errors import ConflictError, NotFoundError, PermissionDeniedError
from crm.services.app_login import MAX_PENDING, SESSIONS
from crm.services.container import build_services

pytestmark = pytest.mark.usefixtures("client_doc")


def test_login_is_approved_once_and_token_stored_as_hash(db, services, admin):
    started = services.app_login.start()
    assert len(started.code) == 4
    assert services.app_login.poll(started.nonce) == ("pending", None)
    assert services.app_login.info(admin, started.login_id).code == started.code
    services.app_login.approve(admin, started.login_id, ADMIN_TG)
    status, token = services.app_login.poll(started.nonce)
    assert status == "approved" and token
    # The token is handed out once; the database keeps only its hash.
    assert services.app_login.poll(started.nonce) == ("expired", None)
    assert token not in str(db.scan(SESSIONS))
    assert services.app_login.resolve(token) == ADMIN_TG
    assert services.app_login.resolve("wrong") is None


def test_only_admin_approves_and_answers_once(services, admin, client_actor):
    started = services.app_login.start()
    with pytest.raises(PermissionDeniedError):
        services.app_login.approve(client_actor, started.login_id, CLIENT_TG)
    services.app_login.reject(admin, started.login_id)
    assert services.app_login.poll(started.nonce) == ("rejected", None)
    with pytest.raises(ConflictError):
        services.app_login.approve(admin, started.login_id, ADMIN_TG)


def test_login_expires_and_pending_is_limited(services, admin, clock):
    started = services.app_login.start()
    clock.current += timedelta(minutes=11)
    assert services.app_login.poll(started.nonce) == ("expired", None)
    with pytest.raises(NotFoundError):
        services.app_login.approve(admin, started.login_id, ADMIN_TG)
    for _ in range(MAX_PENDING):
        services.app_login.start()
    with pytest.raises(ConflictError):
        services.app_login.start()


def test_logout_ends_sessions(services, admin):
    tokens = []
    for _ in range(2):
        started = services.app_login.start()
        services.app_login.approve(admin, started.login_id, ADMIN_TG)
        tokens.append(services.app_login.poll(started.nonce)[1])
    services.app_login.logout(admin, tokens[0])
    assert services.app_login.resolve(tokens[0]) is None
    assert services.app_login.resolve(tokens[1]) == ADMIN_TG
    assert services.app_login.logout_all(admin) == 1
    assert services.app_login.resolve(tokens[1]) is None


def test_app_login_over_http(db, clock):
    services = build_services(db, frozenset({ADMIN_TG}), clock)
    app = create_app(services, ApiConfig(bot_token="123456:TEST-token"))
    app.state.bot_username = "crm_test_bot"
    client = TestClient(app)

    started = client.post("/api/app/login").json()
    assert started["link"] == f"https://t.me/crm_test_bot?start={started['start']}"
    poll = client.post("/api/app/login/poll", json={"nonce": started["nonce"]}).json()
    assert poll == {"status": "pending", "token": None}
    from crm.services.common import Actor

    login_id = started["start"].removeprefix("applogin_")
    services.app_login.approve(
        Actor.telegram(ADMIN_TG, services.roles.resolve(ADMIN_TG)), login_id, ADMIN_TG
    )
    token = client.post("/api/app/login/poll", json={"nonce": started["nonce"]}).json()["token"]

    auth = {"Authorization": f"app {token}"}
    assert client.get("/api/me", headers=auth).json()["role"] == "admin"
    assert client.get("/api/me", headers={"Authorization": "app nope"}).status_code == 401
    assert client.post("/api/app/logout", headers=auth).json() == {"ok": True}
    assert client.get("/api/me", headers=auth).status_code == 401


def test_app_token_of_a_non_admin_is_refused(db, clock, services, admin):
    started = services.app_login.start()
    services.app_login.approve(admin, started.login_id, CLIENT_TG)  # a mistake: not the admin
    token = services.app_login.poll(started.nonce)[1]
    client = TestClient(create_app(services, ApiConfig(bot_token="123456:TEST-token")))
    assert client.get("/api/me", headers={"Authorization": f"app {token}"}).status_code == 403
