"""FastAPI uygulaması ve komuta merkezi."""

from __future__ import annotations

import contextvars
import json
import logging
import os
import queue
import re
import threading
from typing import TYPE_CHECKING
from pathlib import Path
from urllib.parse import quote

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from agents.catalog import AGENTS
from agents.context import add_note, agent_settings, delete_note, memory_notes, save_agents
from agents.progress import bind_progress, reset_progress
from api.auth import (
    AuthError,
    COOKIE,
    MAX_AGE,
    delete_user,
    effective_account,
    identity_from_scope,
    issue_token,
    list_directory,
    login_account,
    public_account,
    register_user,
    set_disabled,
    has_private_access,
    set_invite_code,
    set_private_access,
    team_view,
    update_profile,
)
from api.email_draft import draft_sales_email
from api.pdf_export import build_proposal_pdf, pdf_filename
from api.presence import get_hub, serve_office
from api.proxy import ForwardedProxyMiddleware
from api.report import split_report
from api.schemas import (
    AgentConfigDocument,
    AgentConfigUpdate,
    AgentDirective,
    AgentInfo,
    ChatRequest,
    ChatResponse,
    ExpenseCreate,
    ExpenseRow,
    EmailDraftRequest,
    EmailDraftResponse,
    ExpenseUpdate,
    HealthResponse,
    KnowledgeDocument,
    KnowledgeLibrary,
    LedgerResponse,
    MemoryCreate,
    MemoryDocument,
    MemoryNote,
    Opportunity,
    OpportunityCreate,
    OpportunityUpdate,
    CrmDocument,
    PdfExportRequest,
    ProjectDetail,
    ProjectSummary,
    ReportSections,
    SessionDocument,
    SessionMessage,
    SessionSummary,
)
from config import ROOT, admin_credentials, get_settings
from memory.conversations import clean_session_id, list_sessions, load_session

if TYPE_CHECKING:
    from memory.session import Orchestrator

APP_VERSION = "1.0.0"
PUBLIC_PATHS = {
    "/api/health",
    "/robots.txt",
    "/",
    "/landing",
    "/landing.css",
    "/landing.js",
    "/ui.js",
    "/giris",
    "/manifest.json",
    "/sw.js",
    "/icon-192.png",
    "/icon-512.png",
    "/bcd-logo.jpeg",
    "/static/bcd-logo.jpeg",
    "/static/bcd-logo.png",
    "/static/comwit-logo.png",
    "/static/downloads/BCD-Ofis-Setup.exe",
    "/favicon.ico",
    "/api/auth/login",
    "/api/auth/register",
    "/api/auth/me",
    "/download/windows",
    "/updates/latest.yml",
    "/updates/BCD-Ofis-Setup.exe",
    "/updates/BCD-Ofis-Setup.exe.blockmap",
    "/api/download/info",
    "/api/desktop/version",
    "/config.js",
}
ROBOTS_TXT = "User-agent: *\nDisallow: /\n"
from tools.analysis import build_market_section, build_rnd_section
from tools.crm import create_opportunity, delete_opportunity, list_opportunities, update_opportunity
from tools import finance_tools
from tools.finance_tools import (
    delete_expense_row,
    ledger_totals,
    load_ledger,
    update_expense_row,
)
from tools.github_tools import PROJECTS_DIR, list_projects, load_project
from tools import workspace
from tools.json_store import read_json
from tools.knowledge import KnowledgeError, add_document, delete_document, list_documents

ROOT = Path(__file__).resolve().parents[1]
INDEX = ROOT / "static" / "index.html"
LANDING = ROOT / "static" / "landing.html"
GIRIS = ROOT / "static" / "giris.html"
OFFICE_JS = ROOT / "static" / "office.js"
COLLAB_JS = ROOT / "static" / "collab.js"
STYLE_CSS = ROOT / "static" / "style.css"
APP_JS = ROOT / "static" / "app.js"
MANIFEST = ROOT / "static" / "manifest.json"
SERVICE_WORKER = ROOT / "static" / "sw.js"
ICON_192 = ROOT / "static" / "icon-192.png"
ICON_512 = ROOT / "static" / "icon-512.png"
LOGO = ROOT / "static" / "bcd-logo.jpeg"
LOGO_PNG = ROOT / "static" / "bcd-logo.png"
COMWIT_LOGO = ROOT / "static" / "comwit-logo.png"
WALL_LOGO = ROOT / "static" / "images" / "bcd-logo.png"
WALL_LOGO_HEX = ROOT / "static" / "images" / "bcd-logo-hex.jpg"
WALL_LOGO_CUT = ROOT / "static" / "images" / "bcd-logo-cut.png"
WALL_COMWIT_MARK = ROOT / "static" / "images" / "comwit-mark.png"
INSTALLER_NAME = "BCD-Ofis-Setup.exe"
INSTALLER = ROOT / "static" / "downloads" / INSTALLER_NAME
# Masaüstü uygulamasının otomatik güncellemesi (electron-updater, generic sağlayıcı).
UPDATE_FILES = {
    "latest.yml": "text/yaml",
    INSTALLER_NAME: "application/octet-stream",
    INSTALLER_NAME + ".blockmap": "application/octet-stream",
}


def installer_file() -> Path:
    return INSTALLER


def _sections_for(answer: str, department: str) -> ReportSections:
    return ReportSections(**split_report(answer, department))


def _chat_payload(result: dict) -> ChatResponse:
    return ChatResponse(
        **result,
        sections=_sections_for(result.get("answer") or "", result.get("department") or ""),
    )


def _row(item: dict, *, project: str = "") -> ExpenseRow:
    return ExpenseRow(
        id=str(item.get("id") or ""),
        name=str(item.get("name") or ""),
        category=str(item.get("category") or ""),
        amount=float(item.get("amount") or 0),
        project=str(item.get("project") or project),
    )


def _ledger(message: str = "") -> LedgerResponse:
    payload = load_ledger()
    fixed = [_row(item) for item in payload.get("fixed_monthly") or []]
    projects = [_row(item) for item in payload.get("project_costs") or []]
    totals = ledger_totals(payload)
    income = [_row(item) for item in payload.get("income") or []]
    return LedgerResponse(
        company=str(payload.get("company") or "ComWit"),
        currency=str(payload.get("currency") or "TRY"),
        fixed_monthly=fixed,
        project_costs=projects,
        income=income,
        message=message,
        **totals,
    )


def _summary(record: dict) -> ProjectSummary:
    aciklama = str(record.get("aciklama") or "").strip()
    is_ozeti = str(record.get("is_ozeti") or "").strip()
    description = is_ozeti or aciklama or str(record.get("description") or "").strip()
    return ProjectSummary(
        slug=str(record.get("slug") or ""),
        owner=str(record.get("owner") or ""),
        repo=str(record.get("repo") or ""),
        description=description,
        aciklama=aciklama,
        is_ozeti=is_ozeti,
        url=str(record.get("url") or ""),
        fetched_at=str(record.get("fetched_at") or ""),
    )


def _read_record(slug: str) -> dict:
    if not slug or Path(slug).name != slug or "/" in slug or "\\" in slug:
        raise HTTPException(status_code=404, detail="Proje bulunamadı")
    record = load_project(slug)
    if record is None or str(record.get("slug") or "") != slug:
        try:
            record = read_json(PROJECTS_DIR / f"{slug}.json")
        except (OSError, json.JSONDecodeError):
            record = None
    if not isinstance(record, dict) or str(record.get("slug") or "") != slug:
        raise HTTPException(status_code=404, detail="Proje bulunamadı")
    return record


def _project_detail(record: dict) -> ProjectDetail:
    slug = str(record.get("slug") or "")
    project_name = f"{record.get('owner')}/{record.get('repo')}"
    finance = "\n\n".join(
        [
            str(finance_tools.get_monthly_expenses.invoke({})),
            str(
                finance_tools.simulate_project_budget.invoke(
                    {
                        "project": project_name,
                        "monthly_price": 0,
                        "extra_monthly_cost": 0,
                        "note": "kayıtlı proje",
                    }
                )
            ),
        ]
    )
    description = str(record.get("description") or "").strip()
    executive = f"{record.get('owner')}/{record.get('repo')}\n\n{description or 'Kayıtlı depo özeti.'}"
    return ProjectDetail(
        project=_summary(record),
        sections=ReportSections(
            executive=executive,
            market=build_market_section(slug),
            rnd=build_rnd_section(slug),
            finance=finance,
        ),
    )


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _agent_catalog() -> dict[str, dict]:
    return {agent["id"]: agent for agent in AGENTS}


def _config_document() -> AgentConfigDocument:
    catalog = _agent_catalog()
    rows = []
    for agent_id in ("supervisor", "market", "rnd", "finance"):
        meta = catalog[agent_id]
        saved = agent_settings(agent_id)
        rows.append(
            AgentDirective(
                id=agent_id,
                name=meta["name"],
                description=meta["description"],
                directive=saved["directive"],
                temperature=saved["temperature"],
            )
        )
    return AgentConfigDocument(agents=rows)


def _apply_expense(message: str) -> LedgerResponse:
    if message.startswith("Hata: gider bulunamadı"):
        raise HTTPException(status_code=404, detail=message)
    if message.startswith("Hata"):
        raise HTTPException(status_code=422, detail=message)
    return _ledger(message)


class RobotsTagMiddleware:
    """Her HTTP yanıtına arama motoru yasağı ekler. Auth 401 yanıtları da dahil."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_tagged(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                headers.append((b"x-robots-tag", b"noindex, nofollow"))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_tagged)


class StaticGzipMiddleware:
    """Sayfa ve statik JS/CSS/JSON/SVG yanıtlarını gzip'ler (toplam ~3.6 MB -> ~0.9 MB).

    ASGI katmanıdır (BaseHTTPMiddleware akışı tamponlar). API, SSE akışları, indirmeler ve
    Range istekleri dokunulmadan geçer.
    """

    SUFFIXES = (".js", ".css", ".html", ".svg", ".json", ".webmanifest")
    PAGES = {"/", "/app", "/landing"}

    def __init__(self, app) -> None:
        self.app = app
        self.gzip = GZipMiddleware(app, minimum_size=1024, compresslevel=5)

    def _wanted(self, scope) -> bool:
        if scope["method"] not in ("GET", "HEAD"):
            return False
        path = scope["path"]
        if path.startswith(("/api/", "/static/downloads", "/download")):
            return False
        if not (path in self.PAGES or path.endswith(self.SUFFIXES)):
            return False
        return not any(name == b"range" for name, _ in scope.get("headers", []))

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and self._wanted(scope):
            await self.gzip(scope, receive, send)
            return
        await self.app(scope, receive, send)


class AdminAuthMiddleware:
    """ASGI katmanı. BaseHTTPMiddleware akışı tamponladığı için kullanılmaz."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "websocket":
            if _request_authorized(scope):
                await self.app(scope, receive, send)
                return
            message = await receive()
            if message["type"] == "websocket.connect":
                await send({"type": "websocket.close", "code": 1008})
            return
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        if _request_authorized(scope):
            await self.app(scope, receive, send)
            return
        if scope.get("method") == "GET" and _accepts_html(scope):
            path = scope.get("path") or ""
            # Tanıtım sayfası herkese açık; diğer HTML isteklerinde giriş ekranı.
            page = LANDING if path in {"/", "/landing"} and LANDING.exists() else GIRIS
            if page.exists():
                body = page.read_bytes()
                await send(
                    {
                        "type": "http.response.start",
                        "status": 401 if page == GIRIS else 200,
                        "headers": [
                            [b"content-type", b"text/html; charset=utf-8"],
                            [b"cache-control", b"no-cache"],
                            [b"content-length", str(len(body)).encode()],
                        ],
                    }
                )
                await send({"type": "http.response.body", "body": body})
                return
        body = "Kimlik doğrulaması gerekli.".encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": 401,
                "headers": [
                    [b"content-type", b"text/plain; charset=utf-8"],
                    [b"www-authenticate", b'Basic realm="ComWit"'],
                    [b"content-length", str(len(body)).encode()],
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})


def _accepts_html(scope) -> bool:
    for key, value in scope.get("headers") or []:
        if key.lower() == b"accept":
            return b"text/html" in value.lower()
    return False


def _request_authorized(scope) -> bool:
    if scope.get("path") in PUBLIC_PATHS:
        return True
    if admin_credentials() is None:
        return True
    return identity_from_scope(scope) is not None


class LoginBody(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)
    otp: str = Field(default="", max_length=12)


class RegisterBody(BaseModel):
    invite_code: str = Field(default="", max_length=64)
    name: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=80)
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=128)
    ref: str = Field(default="", max_length=32)


class ProfileBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=80)
    avatar: str | None = Field(default=None, max_length=80)
    style: dict | None = None


class InviteBody(BaseModel):
    code: str = Field(min_length=1, max_length=40)


class ChannelRenameBody(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=64)
    is_locked: bool | None = None
    allowed_roles: list[str] | None = None
    max_users: int | None = Field(default=None, ge=0, le=99)
    user_limit: int | None = Field(default=None, ge=0, le=99)
    category_id: str | None = Field(default=None, max_length=24)
    bitrate: int | None = None
    is_stage: bool | None = None
    is_temp_generator: bool | None = None
    chat_enabled: bool | None = None
    overrides: dict | None = None


class ChannelBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    kind: str = "text"
    category_id: str = Field(default="", max_length=24)
    max_users: int | None = Field(default=None, ge=0, le=99)
    user_limit: int | None = Field(default=None, ge=0, le=99)
    is_locked: bool | None = None
    is_private: bool | None = None
    allowed_roles: list[str] | None = None
    bitrate: int | None = None
    is_stage: bool | None = None
    is_temp_generator: bool | None = None
    chat_enabled: bool | None = None


class ScreenBody(BaseModel):
    type: str = "screen_media"
    action: str = ""
    mode: str = "youtube"
    video_id: str = ""
    youtubeId: str = ""
    url: str = ""
    title: str = ""
    timestamp: int = 0


def _same_code(a: str, b: str) -> bool:
    import secrets

    return secrets.compare_digest(a.strip().upper().encode("utf-8"), b.strip().upper().encode("utf-8"))


def _private_guard(request: Request) -> None:
    """AI Departmanları, Canlı Finans Defteri ve Kayıtlı Projeler: yalnız kurucu ve kurucunun izin verdiği üyeler."""
    if admin_credentials() is None:  # kimlik doğrulama kapalı (yerel geliştirme)
        return
    account = identity_from_scope(request.scope)
    if account is None:
        raise HTTPException(status_code=401, detail="Oturum yok.")
    if not has_private_access(account):
        raise HTTPException(status_code=403, detail="Bu bölüm yalnız kurucuya ve izin verilen kişilere açık.")


class PrivateAccessBody(BaseModel):
    allowed: bool


def _call_auth(func, *args):
    try:
        return func(*args)
    except AuthError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


def _session_response(account: dict, request: Request) -> JSONResponse:
    response = JSONResponse(public_account(account))
    client = request.client.host if request.client else ""
    response.set_cookie(
        COOKIE,
        issue_token(account, request.headers.get("user-agent", ""), client),
        max_age=MAX_AGE,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
        path="/",
    )
    return response


def _require_founder(request: Request) -> dict:
    account = identity_from_scope(request.scope)
    if account is None:
        raise HTTPException(status_code=401, detail="Oturum yok.")
    if account["role"] != "founder":
        raise HTTPException(status_code=403, detail="Bu işlem yalnız kurucuya açık.")
    return account


WORKSPACE_HEADER = b"x-community"


def _header(scope, name: bytes) -> str:
    for key, value in scope.get("headers") or []:
        if key.lower() == name:
            return value.decode("latin-1").strip()
    return ""


class WorkspaceMiddleware:
    """`X-Community` başlığındaki topluluğun çalışma alanını isteğe bağlar.

    Üye olmayan kişi başka bir topluluğun verisine erişemez (403).
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        wanted = _header(scope, WORKSPACE_HEADER)
        community_id = workspace.clean(wanted)
        if wanted and community_id != wanted:
            await _plain(send, 400, "Topluluk kimliği geçersiz.")
            return
        if community_id != workspace.DEFAULT_ID:
            from tools.communities import is_member_username

            account = effective_account(scope)
            username = str((account or {}).get("username") or "")
            if not username or not is_member_username(community_id, username, str(account.get("role") or "")):
                await _plain(send, 403, "Bu topluluğun üyesi değilsiniz.")
                return
        token = workspace.activate(community_id)
        try:
            await self.app(scope, receive, send)
        finally:
            workspace.reset(token)


async def _plain(send, status: int, text: str) -> None:
    body = json.dumps({"detail": text}, ensure_ascii=False).encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [[b"content-type", b"application/json"], [b"content-length", str(len(body)).encode()]],
        }
    )
    await send({"type": "http.response.body", "body": body})


def _workspace_doc() -> dict:
    from tools.communities import load

    doc = load(workspace.current())
    if doc is None:
        raise HTTPException(status_code=404, detail="Topluluk bulunamadı.")
    return doc


def _require_agents() -> None:
    """Ajanlar yalnız BCD'de ve kurucunun ajanları açtığı topluluklarda çalışır."""
    if not _workspace_doc().get("agents_enabled"):
        raise HTTPException(status_code=403, detail="Bu toplulukta ajanlar kapalı.")


def _require_manage(request: Request) -> None:
    """Finans defteri ve ajan ayarlarını yalnız "sunucuyu yönet" yetkisi olanlar değiştirir."""
    from tools.communities import can

    if not can(_workspace_doc(), effective_account(request.scope), "manage_server"):
        raise HTTPException(status_code=403, detail="Bu işlem için yönetici yetkisi gerekli.")


def _release_redirect(name: str) -> Response | None:
    """Yerelde olmayan kurulum/güncelleme dosyasını GitHub Release'teki kopyasına yönlendirir."""
    from tools.releases import download_location

    location = download_location(name)
    if not location:
        return None
    return Response(status_code=302, headers={"Location": location, "Cache-Control": "no-store"})


def create_app(orchestrator: Orchestrator | None = None) -> FastAPI:
    app = FastAPI(
        title="ComWit — Çoklu Ajan Komuta Merkezi",
        version=APP_VERSION,
        summary="Yönetici ajan GitHub deposunu pazar, Ar-Ge ve finans uzmanlarıyla tek raporda toplar.",
    )
    # Arayüz başka bir adresten sunuluyorsa (PUBLIC_SERVER_URL) o adres CORS_ORIGINS'e yazılır;
    # çerezli istekler yalnız bu listedeki adreslerden kabul edilir.
    origins = [item.strip().rstrip("/") for item in os.getenv("CORS_ORIGINS", "").split(",") if item.strip()]
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins or ["*"],
        allow_credentials=bool(origins),
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(WorkspaceMiddleware)
    app.add_middleware(AdminAuthMiddleware)
    app.add_middleware(RobotsTagMiddleware)
    app.add_middleware(ForwardedProxyMiddleware)
    app.add_middleware(StaticGzipMiddleware)
    from api.account import router as account_router
    from api.bot_system import router as bots_router
    from api.communities import router as communities_router
    from api.connections import (
        auth_callback_router,
        auth_connect_router,
        auth_oauth_router,
        auth_steam_router,
        router as connections_router,
        user_api_router,
    )
    from api.social import router as social_router
    from api.feed import router as feed_router
    from api.support import router as support_router
    from api.channel_meta import router as channel_meta_router
    from api.universities import router as universities_router

    app.include_router(account_router)
    app.include_router(connections_router)
    app.include_router(user_api_router)
    app.include_router(auth_connect_router)
    app.include_router(auth_callback_router)
    app.include_router(auth_steam_router)
    app.include_router(auth_oauth_router)
    app.include_router(communities_router)
    app.include_router(social_router)
    app.include_router(feed_router)
    app.include_router(bots_router)
    app.include_router(support_router)
    app.include_router(channel_meta_router)
    app.include_router(universities_router)
    # LangGraph ve ajanlar açılışı yavaşlatmasın diye orkestratör ilk kullanımda (ya da açılıştan sonra
    # arka planda) kurulur; kurulum hatası ilk sohbet isteğinde görünür.
    runner_lock = threading.Lock()
    runner_box: list[Orchestrator | None] = [orchestrator]

    def current_runner() -> Orchestrator:
        with runner_lock:
            if runner_box[0] is None:
                from memory.session import get_orchestrator

                runner_box[0] = get_orchestrator()
            return runner_box[0]

    class _Runner:
        @staticmethod
        def ask(message: str, session_id: str | None = None) -> dict:
            return current_runner().ask(message, session_id)

    runner = _Runner()

    # Orkestratör (langgraph + langsmith + requests ...) ~32 MB RAM tutar; ilk sohbete kadar yüklenmez.
    # İlk yanıtın ~0.5 sn daha hızlı olması için PRELOAD_AGENTS=1 ile açılışta arka planda yüklenebilir.
    if orchestrator is None and os.getenv("PRELOAD_AGENTS", "").strip().lower() in {"1", "true", "yes", "on"}:

        @app.on_event("startup")
        def _warm_orchestrator() -> None:
            def build() -> None:
                try:
                    current_runner()
                except Exception:  # noqa: BLE001 - hata ilk sohbet isteğinde yeniden denenir ve görünür
                    logging.getLogger(__name__).exception("Orkestratör ön yüklemesi başarısız")

            threading.Thread(target=build, name="warm-orchestrator", daemon=True).start()

    @app.on_event("startup")
    def _start_memtrim() -> None:
        from api import memtrim

        memtrim.start()

    try:
        get_hub().load_persisted()
    except Exception:
        pass

    @app.get("/robots.txt", include_in_schema=False)
    def robots() -> PlainTextResponse:
        return PlainTextResponse(ROBOTS_TXT, media_type="text/plain")

    @app.get("/", include_in_schema=False)
    def home() -> FileResponse:
        # Ana adres her zaman tanıtım & indirme vitrini; uygulama /app'tedir.
        return FileResponse(LANDING, media_type="text/html", headers={"Cache-Control": "no-cache"})

    @app.get("/app", include_in_schema=False)
    def app_home() -> FileResponse:
        return FileResponse(INDEX, headers={"Cache-Control": "no-cache"})

    @app.get("/landing", include_in_schema=False)
    def landing_page() -> FileResponse:
        return FileResponse(LANDING, media_type="text/html", headers={"Cache-Control": "no-cache"})

    @app.get("/landing.css", include_in_schema=False)
    def landing_css() -> FileResponse:
        return FileResponse(ROOT / "static" / "landing.css", media_type="text/css", headers={"Cache-Control": "no-cache"})

    @app.get("/landing.js", include_in_schema=False)
    def landing_js() -> FileResponse:
        return FileResponse(ROOT / "static" / "landing.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/ui.js", include_in_schema=False)
    def ui_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "ui.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/mobile.js", include_in_schema=False)
    def mobile_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "mobile.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/static/downloads/BCD-Ofis-Setup.exe", include_in_schema=False)
    def static_windows_installer():
        path = installer_file()
        if path.is_file():
            return FileResponse(path, media_type="application/octet-stream", filename=INSTALLER_NAME)
        remote = _release_redirect(INSTALLER_NAME)
        if remote is not None:
            return remote
        return JSONResponse(status_code=404, content={"detail": "Kurulum dosyası henüz yok."})

    @app.get("/office.js", include_in_schema=False)
    def office_scene() -> FileResponse:
        return FileResponse(OFFICE_JS, media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/settings.js", include_in_schema=False)
    def settings_client() -> FileResponse:
        return FileResponse(ROOT / "static" / "settings.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/music.js", include_in_schema=False)
    def music_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "music.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/games.js", include_in_schema=False)
    def games_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "games.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    _ASSET_TYPES = {
        ".glb": "model/gltf-binary",
        ".wasm": "application/wasm",
        ".js": "text/javascript",
    }

    @app.get("/static/{kind}/{asset_path:path}", include_in_schema=False)
    def static_assets(kind: str, asset_path: str):
        """3D modeller (GLB), Draco çözücü ve ES modülleri; yalnız izin verilen klasörler ve türler."""
        if kind not in {"models", "vendor", "modules"}:
            return JSONResponse(status_code=404, content={"detail": "Bulunamadı."})
        base = (ROOT / "static" / kind).resolve()
        target = (base / asset_path).resolve()
        media = _ASSET_TYPES.get(target.suffix.lower())
        if media is None or base not in target.parents or not target.is_file():
            return JSONResponse(status_code=404, content={"detail": "Bulunamadı."})
        return FileResponse(target, media_type=media, headers={"Cache-Control": "no-cache"})

    @app.get("/okey101_3d.js", include_in_schema=False)
    def okey101_3d_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "okey101_3d.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/table3d_games.js", include_in_schema=False)
    def table3d_games_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "table3d_games.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/okey101_rules.js", include_in_schema=False)
    def okey101_rules_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "okey101_rules.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/okey101_drag.js", include_in_schema=False)
    def okey101_drag_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "okey101_drag.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/okey101.js", include_in_schema=False)
    def okey101_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "okey101.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/okey101.css", include_in_schema=False)
    def okey101_style() -> FileResponse:
        return FileResponse(ROOT / "static" / "okey101.css", media_type="text/css", headers={"Cache-Control": "no-cache"})

    @app.get("/minigames.js", include_in_schema=False)
    def minigames_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "minigames.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/sharepop.js", include_in_schema=False)
    def sharepop_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "sharepop.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/peercard.js", include_in_schema=False)
    def peercard_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "peercard.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/chatshare.js", include_in_schema=False)
    def chatshare_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "chatshare.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/channels.js", include_in_schema=False)
    def channels_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "channels.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/social.js", include_in_schema=False)
    def social_client() -> FileResponse:
        return FileResponse(ROOT / "static" / "social.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/barber.js", include_in_schema=False)
    def barber_client() -> FileResponse:
        return FileResponse(ROOT / "static" / "barber.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/feed.js", include_in_schema=False)
    def feed_client() -> FileResponse:
        return FileResponse(ROOT / "static" / "feed.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/universities.js", include_in_schema=False)
    def universities_client() -> FileResponse:
        return FileResponse(ROOT / "static" / "universities.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/topic-badges.js", include_in_schema=False)
    def topic_badges_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "topic-badges.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/channel-settings.js", include_in_schema=False)
    def channel_settings_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "channel-settings.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/communities.js", include_in_schema=False)
    def communities_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "communities.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/bots.js", include_in_schema=False)
    def bots_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "bots.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/ux-hub.js", include_in_schema=False)
    def ux_hub_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "ux-hub.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/collab.js", include_in_schema=False)
    def collab_script() -> FileResponse:
        return FileResponse(COLLAB_JS, media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/chatflow.js", include_in_schema=False)
    def chatflow_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "chatflow.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/sounds.js", include_in_schema=False)
    def sounds_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "sounds.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/appsettings.js", include_in_schema=False)
    def appsettings_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "appsettings.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/profilecard.js", include_in_schema=False)
    def profilecard_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "profilecard.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/account.js", include_in_schema=False)
    def account_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "account.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/mentions.js", include_in_schema=False)
    def mentions_script() -> FileResponse:
        return FileResponse(ROOT / "static" / "mentions.js", media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/style.css", include_in_schema=False)
    def office_style() -> FileResponse:
        return FileResponse(STYLE_CSS, media_type="text/css", headers={"Cache-Control": "no-cache"})

    @app.get("/config.js", include_in_schema=False)
    def client_config() -> Response:
        from config import public_server_url

        body = "window.BCD_SERVER_URL = " + json.dumps(public_server_url()) + ";\n"
        return Response(body, media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/app.js", include_in_schema=False)
    def office_client() -> FileResponse:
        return FileResponse(APP_JS, media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/giris", include_in_schema=False)
    def giris() -> FileResponse:
        return FileResponse(GIRIS, media_type="text/html", headers={"Cache-Control": "no-cache"})

    @app.get("/manifest.json", include_in_schema=False)
    def manifest() -> FileResponse:
        return FileResponse(MANIFEST, media_type="application/manifest+json", headers={"Cache-Control": "no-cache"})

    @app.get("/sw.js", include_in_schema=False)
    def service_worker() -> FileResponse:
        return FileResponse(SERVICE_WORKER, media_type="text/javascript", headers={"Cache-Control": "no-cache"})

    @app.get("/icon-192.png", include_in_schema=False)
    def icon_192() -> FileResponse:
        return FileResponse(ICON_192, media_type="image/png")

    @app.get("/icon-512.png", include_in_schema=False)
    def icon_512() -> FileResponse:
        return FileResponse(ICON_512, media_type="image/png")

    @app.get("/images/bcd-logo.png", include_in_schema=False)
    def wall_logo() -> FileResponse:
        return FileResponse(WALL_LOGO, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})

    @app.get("/images/bcd-logo-hex.jpg", include_in_schema=False)
    def wall_logo_hex() -> FileResponse:
        return FileResponse(WALL_LOGO_HEX, media_type="image/jpeg", headers={"Cache-Control": "no-cache"})

    @app.get("/images/bcd-logo-cut.png", include_in_schema=False)
    def wall_logo_cut() -> FileResponse:
        return FileResponse(WALL_LOGO_CUT, media_type="image/png", headers={"Cache-Control": "no-cache"})

    @app.get("/images/comwit-mark.png", include_in_schema=False)
    def wall_comwit_mark() -> FileResponse:
        return FileResponse(WALL_COMWIT_MARK, media_type="image/png", headers={"Cache-Control": "no-cache"})

    @app.get("/favicon.ico", include_in_schema=False)
    def favicon() -> FileResponse:
        return FileResponse(ROOT / "static" / "favicon.ico", media_type="image/x-icon", headers={"Cache-Control": "public, max-age=86400"})

    @app.get("/static/bcd-logo.png", include_in_schema=False)
    def logo_png() -> FileResponse:
        return FileResponse(LOGO_PNG, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})

    @app.get("/static/comwit-logo.png", include_in_schema=False)
    def comwit_logo() -> FileResponse:
        return FileResponse(COMWIT_LOGO, media_type="image/png", headers={"Cache-Control": "no-cache"})

    @app.get("/bcd-logo.jpeg", include_in_schema=False)
    @app.get("/static/bcd-logo.jpeg", include_in_schema=False)
    def company_logo() -> FileResponse:
        return FileResponse(LOGO, media_type="image/jpeg", headers={"Cache-Control": "no-cache"})

    @app.get("/api/download/info", tags=["sistem"])
    def download_info() -> dict:
        path = installer_file()
        ready = path.is_file()
        size = path.stat().st_size if ready else 0
        if not ready:
            # Bulutta dosya GitHub Release'tedir (bkz. tools/releases.py).
            from tools.releases import asset

            remote = asset(INSTALLER_NAME)
            ready = remote is not None
            size = int((remote or {}).get("size") or 0)
        return {
            "available": ready,
            "filename": INSTALLER_NAME,
            "bytes": size,
            "url": "/download/windows",
            "detail": "" if ready else "Windows kurulum dosyası henüz derlenmedi.",
        }

    @app.get("/download/windows", include_in_schema=False)
    def download_windows():
        path = installer_file()
        if not path.is_file():
            remote = _release_redirect(INSTALLER_NAME)
            if remote is not None:
                return remote
            return JSONResponse(
                status_code=404,
                content={
                    "available": False,
                    "filename": INSTALLER_NAME,
                    "detail": "Windows kurulum dosyası henüz derlenmedi. desktop-app klasöründe npm run dist çalıştırın.",
                },
            )
        return FileResponse(path, media_type="application/octet-stream", filename=INSTALLER_NAME)

    @app.get("/updates/{name}", include_in_schema=False)
    def desktop_update(name: str):
        media_type = UPDATE_FILES.get(name)
        path = INSTALLER.parent / name
        if media_type is not None and not path.is_file():
            remote = _release_redirect(name)
            if remote is not None:
                return remote
        if media_type is None or not path.is_file():
            return JSONResponse(status_code=404, content={"detail": "Güncelleme dosyası yok."})
        headers = {"Cache-Control": "no-cache"} if name == "latest.yml" else {}
        return FileResponse(path, media_type=media_type, headers=headers)

    @app.post("/api/auth/login", tags=["kimlik"])
    def auth_login(body: LoginBody, request: Request) -> JSONResponse:
        account = _call_auth(login_account, body.username, body.password, body.otp)
        return _session_response(account, request)

    @app.post("/api/auth/register", tags=["kimlik"])
    def auth_register(body: RegisterBody, request: Request) -> JSONResponse:
        from api.auth import current_invite_code
        from tools import communities as community_store

        code = (body.invite_code or "").strip()
        target = None
        team = bool(code) and _same_code(code, current_invite_code())
        if code and not team:
            target = community_store.find_by_invite(code)
            if target is None:
                raise HTTPException(status_code=403, detail="Davet kodu hatalı.")
        account = _call_auth(register_user, "", body.name, body.title, body.username, body.password, body.ref, False)
        # Ekip kodu: ana topluluk. Topluluk kodu: yalnız o topluluk. Kodsuz: hiçbiri.
        if not team:
            community_store.set_default_access(account["username"], False)
        if target is not None:
            community_store.add_member(target, account)
        return _session_response(account, request)

    @app.post("/api/auth/logout", tags=["kimlik"])
    def auth_logout(request: Request) -> JSONResponse:
        from api.account import end_session

        end_session(identity_from_scope(request.scope))
        response = JSONResponse({"authenticated": False})
        response.delete_cookie(COOKIE, path="/", secure=request.url.scheme == "https")
        return response

    @app.get("/api/auth/me", tags=["kimlik"])
    def auth_me(request: Request) -> dict:
        account = identity_from_scope(request.scope)
        if account is None:
            return {"authenticated": False, "auth_required": admin_credentials() is not None}
        from api.account import public_extras

        return {**public_account(account), **public_extras(account)}

    @app.patch("/api/auth/me", tags=["kimlik"])
    async def auth_update_me(body: ProfileBody, request: Request) -> dict:
        account = identity_from_scope(request.scope)
        if account is None:
            raise HTTPException(status_code=401, detail="Oturum yok.")
        saved = _call_auth(update_profile, account, body.name, body.title, body.avatar, body.style)
        from api.presence import get_hub

        await get_hub().announce_profile(saved["username"])
        return public_account(saved)

    @app.get("/api/auth/directory", tags=["kimlik"])
    def auth_directory(request: Request) -> dict:
        if admin_credentials() is not None and identity_from_scope(request.scope) is None:
            raise HTTPException(status_code=401, detail="Oturum yok.")
        return {"people": list_directory()}

    @app.get("/api/auth/team", tags=["kimlik"])
    def auth_team(request: Request) -> dict:
        _require_founder(request)
        return team_view()

    @app.post("/api/auth/invite", tags=["kimlik"])
    def auth_invite(body: InviteBody, request: Request) -> dict:
        _require_founder(request)
        code = _call_auth(set_invite_code, body.code)
        return {"invite_code": code}

    @app.post("/api/auth/users/{username}/private-access", tags=["kimlik"])
    def auth_private_access(username: str, body: PrivateAccessBody, request: Request) -> dict:
        _require_founder(request)
        return _call_auth(set_private_access, username, body.allowed)

    @app.post("/api/auth/users/{username}/disable", tags=["kimlik"])
    async def auth_disable(username: str, request: Request) -> dict:
        _require_founder(request)
        result = _call_auth(set_disabled, username, True)
        await get_hub().kick(result["username"])
        return result

    @app.post("/api/auth/users/{username}/enable", tags=["kimlik"])
    def auth_enable(username: str, request: Request) -> dict:
        _require_founder(request)
        return _call_auth(set_disabled, username, False)

    @app.delete("/api/auth/users/{username}", tags=["kimlik"])
    async def auth_delete(username: str, request: Request) -> dict:
        _require_founder(request)
        result = _call_auth(delete_user, username)
        await get_hub().kick(result["username"])
        return result

    @app.get("/api/channels", tags=["ofis"])
    def channels(request: Request) -> dict:
        account = effective_account(request.scope) or {}
        return get_hub().snapshot(str(account.get("username") or ""), str(account.get("role") or ""))

    @app.get("/api/channels/{channel}/messages", tags=["ofis"])
    def channel_messages(channel: str, request: Request, before: str = "", limit: int = 50) -> dict:
        account = effective_account(request.scope) or {}
        rows = get_hub().channel_page(str(account.get("username") or ""), str(account.get("role") or ""), channel, before, limit)
        if rows is None:
            raise HTTPException(status_code=404, detail="Kanal bulunamadı.")
        return {"channel": channel, "messages": rows}

    @app.post("/api/channels", tags=["ofis"])
    async def create_channel(body: ChannelBody, request: Request) -> dict:
        from tools.communities import CHANNEL_PUBLIC_KEYS, DEFAULT_ID, CommunityError, add_channel, channel_public

        limit = body.max_users if body.max_users is not None else body.user_limit
        try:
            row = add_channel(
                effective_account(request.scope),
                DEFAULT_ID,
                body.name,
                body.kind,
                body.category_id or None,
                max_users=limit,
                is_locked=body.is_locked if body.is_locked is not None else body.is_private,
                allowed_roles=body.allowed_roles,
                bitrate=body.bitrate,
                is_stage=body.is_stage,
                is_temp_generator=body.is_temp_generator,
                chat_enabled=body.chat_enabled,
            )
        except CommunityError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
        row = channel_public({**row, "key": row.get("key") or row["name"]})
        if row["kind"] == "text":
            get_hub().ensure_text_channel(row["name"])
        await get_hub().broadcast({"type": "channel", "channel": row})
        return {key: row.get(key) for key in CHANNEL_PUBLIC_KEYS if key in row}

    @app.post("/api/channels/{channel}/spawn-temp", tags=["ofis"])
    async def spawn_temp_channel(channel: str, request: Request) -> dict:
        """Özel oda oluşturucudan geçici sesli oda üretir."""
        from tools.communities import CHANNEL_PUBLIC_KEYS, CommunityError, spawn_temp_voice, split_channel_key

        community_id, name = split_channel_key(channel)
        try:
            row = spawn_temp_voice(effective_account(request.scope), community_id, name)
        except CommunityError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
        await get_hub().broadcast(
            {"type": "channel", "channel": row},
            audience=get_hub()._channel_audience(str(row.get("key") or "")),
        )
        if ":" in str(row.get("key") or ""):
            await get_hub().broadcast_community(community_id)
        return {key: row.get(key) for key in CHANNEL_PUBLIC_KEYS if key in row}

    @app.patch("/api/channels/{channel}", tags=["ofis"])
    async def rename_channel(channel: str, body: ChannelRenameBody, request: Request) -> dict:
        """Kanal adı ve erişim ayarlarını (kilit / roller / limit) günceller."""
        from tools.communities import CHANNEL_PUBLIC_KEYS, CommunityError, patch_channel, split_channel_key

        community_id, name = split_channel_key(channel)
        try:
            row = patch_channel(
                effective_account(request.scope),
                community_id,
                name,
                label=body.label,
                is_locked=body.is_locked,
                allowed_roles=body.allowed_roles,
                max_users=body.max_users if body.max_users is not None else body.user_limit,
                category_id=body.category_id,
                bitrate=body.bitrate,
                is_stage=body.is_stage,
                is_temp_generator=body.is_temp_generator,
                chat_enabled=body.chat_enabled,
                overrides=body.overrides,
            )
        except CommunityError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
        access_keys = (
            body.is_locked, body.allowed_roles, body.max_users, body.user_limit,
            body.bitrate, body.is_stage, body.is_temp_generator, body.chat_enabled, body.category_id,
            body.overrides,
        )
        access_only = body.label is None and any(value is not None for value in access_keys)
        if access_only:
            await get_hub().channel_updated(row)
        else:
            await get_hub().channel_renamed(row)
            if any(value is not None for value in access_keys):
                await get_hub().channel_updated(row)
        if ":" in channel:
            await get_hub().broadcast_community(community_id)
        return {key: row.get(key) for key in CHANNEL_PUBLIC_KEYS if key in row}

    @app.delete("/api/channels/{channel}", tags=["ofis"])
    async def delete_channel(channel: str, request: Request) -> dict:
        """Kanalı ve mesaj geçmişini kalıcı olarak siler; sesli kanaldakilerin bağlantısı kapanır."""
        from tools.communities import CommunityError, remove_channel, split_channel_key

        community_id, name = split_channel_key(channel)
        try:
            row = remove_channel(effective_account(request.scope), community_id, name)
        except CommunityError as exc:
            raise HTTPException(status_code=exc.status, detail=exc.detail) from exc
        await get_hub().channel_removed(row, community_id)
        if ":" in channel:
            await get_hub().broadcast_community(community_id)
        return {"deleted": True, "key": row["key"]}

    @app.get("/api/desktop/version", tags=["sistem"])
    def desktop_version() -> dict:
        package = ROOT / "desktop-app" / "package.json"
        version = "0.0.0"
        try:
            version = str(json.loads(package.read_text(encoding="utf-8")).get("version") or version)
        except (OSError, json.JSONDecodeError):
            version = "0.0.0"
        return {
            "version": version,
            "download_url": "/download/windows",
            "release_notes": "ComWit masaüstü istemcisinin yeni kurulumu hazır.",
        }

    def _screen_office(request: Request) -> str:
        """İstenen 3D oda (?room=); yoksa etkin topluluğun lobisi. Odaya giriş hakkı denetlenir."""
        room = str(request.query_params.get("room") or "").strip()[:80]
        if not room:
            return workspace.current()
        from tools.communities import ID_RE, channel_kind, is_member_username, may_use_channel

        account = effective_account(request.scope) or {}
        username, role = str(account.get("username") or ""), str(account.get("role") or "")
        if ID_RE.fullmatch(room):
            allowed = room == "bcd" or (username and is_member_username(room, username, role))
        elif ":" in room:
            allowed = bool(username) and may_use_channel(room, username, role) and channel_kind(room) == "voice"
        else:
            allowed = room == "room" or channel_kind(room) == "voice"
        if not allowed:
            raise HTTPException(status_code=403, detail="Bu 3D odaya erişiminiz yok.")
        return room

    @app.get("/api/office/screen", tags=["ofis"])
    def office_screen_state(request: Request) -> dict:
        return {"office_screen_state": get_hub().media_view(_screen_office(request))}

    @app.post("/api/office/screen", tags=["ofis"])
    async def office_screen(body: ScreenBody, request: Request) -> dict:
        office = _screen_office(request)
        hub = get_hub()
        event = hub.publish_screen(body.model_dump(), office)
        if event is None:
            raise HTTPException(status_code=422, detail="YouTube videosu okunamadı.")
        await hub.broadcast(event, audience=hub.in_office(office))
        return {"office_screen_state": hub.media_view(office)}

    @app.websocket("/ws/office")
    async def office_ws(websocket: WebSocket) -> None:
        await serve_office(websocket)

    @app.get("/api/health", response_model=HealthResponse, tags=["sistem"])
    def health() -> HealthResponse:
        settings = get_settings()
        return HealthResponse(
            status="ok",
            version=APP_VERSION,
            llm_configured=settings.configured,
            provider=settings.provider,
            model=settings.model,
            agents=[AgentInfo(**agent) for agent in AGENTS],
            ui="20261211-23",
        )

    @app.get("/api/agents", response_model=list[AgentInfo], tags=["sistem"], dependencies=[Depends(_private_guard)])
    def agents() -> list[AgentInfo]:
        return [AgentInfo(**agent) for agent in AGENTS]

    def _session_document(session_id: str) -> SessionDocument:
        payload = load_session(session_id)
        messages: list[SessionMessage] = []
        for item in payload.get("messages") or []:
            plan = item.get("plan")
            messages.append(
                SessionMessage(
                    role=str(item.get("role") or ""),
                    text=str(item.get("text") or ""),
                    created_at=str(item.get("created_at") or ""),
                    dialogue=str(item.get("dialogue") or ""),
                    plan=plan if isinstance(plan, dict) else None,
                )
            )
        pending = payload.get("pending_plan")
        return SessionDocument(
            id=str(payload.get("id") or session_id),
            title=str(payload.get("title") or "Yeni sohbet"),
            updated_at=str(payload.get("updated_at") or ""),
            pending_plan=pending if isinstance(pending, dict) else None,
            messages=messages,
        )

    @app.get("/api/sessions", response_model=list[SessionSummary], tags=["sohbet"], dependencies=[Depends(_private_guard)])
    def read_sessions() -> list[SessionSummary]:
        return [SessionSummary(**row) for row in list_sessions()]

    @app.get("/api/sessions/{session_id}", response_model=SessionDocument, tags=["sohbet"], dependencies=[Depends(_private_guard)])
    def read_session(session_id: str) -> SessionDocument:
        cleaned = clean_session_id(session_id)
        if not cleaned:
            raise HTTPException(status_code=404, detail="Oturum bulunamadı.")
        return _session_document(cleaned)

    @app.post("/api/chat", response_model=ChatResponse, tags=["sohbet"], dependencies=[Depends(_private_guard)])
    def chat(payload: ChatRequest) -> ChatResponse:
        _require_agents()
        return _chat_payload(runner.ask(payload.message, payload.session_id))

    @app.post("/api/chat/stream", tags=["sohbet"], dependencies=[Depends(_private_guard)])
    def chat_stream(payload: ChatRequest) -> StreamingResponse:
        _require_agents()

        def events():
            yield _sse({"phase": "supervisor", "id": "supervisor", "label": "Yönetici isteği ayırıyor", "status": "running"})
            mailbox: queue.Queue = queue.Queue()
            holder: dict = {}

            def work() -> None:
                token = bind_progress(mailbox.put)
                try:
                    holder["result"] = runner.ask(payload.message, payload.session_id)
                except Exception:
                    holder["result"] = {
                        "session_id": payload.session_id or "",
                        "department": "supervisor",
                        "route": "general",
                        "reason": "error",
                        "mode": "mock",
                        "tools_used": [],
                        "answer": "İstek işlenirken bir hata oluştu. Lütfen yeniden deneyin.",
                        "trace": [],
                    }
                finally:
                    reset_progress(token)
                    mailbox.put(None)

            # Ajan iş parçacığı isteğin topluluk alanında çalışmalı.
            context = contextvars.copy_context()
            threading.Thread(target=context.run, args=(work,), daemon=True).start()
            while True:
                try:
                    item = mailbox.get(timeout=10)
                except queue.Empty:
                    yield ": ping\n\n"
                    continue
                if item is None:
                    break
                yield _sse(item)
            body = _chat_payload(holder["result"]).model_dump()
            for tool in body["tools_used"]:
                yield _sse(
                    {
                        "phase": "tool",
                        "tool": tool,
                        "department": body["department"],
                        "label": tool,
                    }
                )
            yield _sse({"phase": "done", **body})

        return StreamingResponse(
            events(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @app.get("/api/projects", response_model=list[ProjectSummary], tags=["projeler"], dependencies=[Depends(_private_guard)])
    def projects() -> list[ProjectSummary]:
        found: list[ProjectSummary] = []
        for _, record in reversed(list_projects()):
            found.append(_summary(record))
        return found

    @app.get("/api/projects/{slug}", response_model=ProjectDetail, tags=["projeler"], dependencies=[Depends(_private_guard)])
    def project_detail(slug: str) -> ProjectDetail:
        return _project_detail(_read_record(slug))

    @app.get("/api/expenses", response_model=LedgerResponse, tags=["finans"], dependencies=[Depends(_private_guard)])
    def expenses() -> LedgerResponse:
        return _ledger()

    @app.post("/api/expenses", response_model=LedgerResponse, tags=["finans"], dependencies=[Depends(_private_guard)])
    def create_expense(payload: ExpenseCreate, request: Request) -> LedgerResponse:
        _require_manage(request)
        message = str(
            finance_tools.add_expense.invoke(
                {
                    "name": payload.name,
                    "amount": payload.amount,
                    "category": payload.category,
                    "project": payload.project,
                }
            )
        )
        if message.startswith("Hata"):
            raise HTTPException(status_code=422, detail=message)
        return _ledger(message)

    @app.patch("/api/expenses/{expense_id}", response_model=LedgerResponse, tags=["finans"], dependencies=[Depends(_private_guard)])
    def update_expense(expense_id: str, payload: ExpenseUpdate, request: Request) -> LedgerResponse:
        _require_manage(request)
        fields = payload.model_dump(exclude_unset=True)
        return _apply_expense(update_expense_row(expense_id, **fields))

    @app.delete("/api/expenses/{expense_id}", response_model=LedgerResponse, tags=["finans"], dependencies=[Depends(_private_guard)])
    def remove_expense(expense_id: str, request: Request) -> LedgerResponse:
        _require_manage(request)
        return _apply_expense(delete_expense_row(expense_id))

    @app.get("/api/agents/config", response_model=AgentConfigDocument, tags=["ajanlar"], dependencies=[Depends(_private_guard)])
    def read_agent_config() -> AgentConfigDocument:
        return _config_document()

    @app.post("/api/agents/config", response_model=AgentConfigDocument, tags=["ajanlar"], dependencies=[Depends(_private_guard)])
    def write_agent_config(payload: AgentConfigUpdate, request: Request) -> AgentConfigDocument:
        _require_manage(request)
        ids = [agent.id for agent in payload.agents]
        if set(ids) != {"supervisor", "market", "rnd", "finance"}:
            raise HTTPException(status_code=422, detail="Dört ajanın tamamı gerekli.")
        save_agents([agent.model_dump() for agent in payload.agents])
        return _config_document()

    @app.get("/api/knowledge", response_model=KnowledgeLibrary, tags=["bilgi-bankasi"], dependencies=[Depends(_private_guard)])
    def read_knowledge() -> KnowledgeLibrary:
        return KnowledgeLibrary(documents=[KnowledgeDocument(**row) for row in list_documents()])

    @app.post("/api/attachments", tags=["sohbet"])
    async def upload_attachment(request: Request, file: UploadFile = File(...), community: str = "") -> dict:
        from tools.attachments import AttachmentError, public_view, save_attachment
        from tools.communities import upload_limit_bytes

        # Topluluk bağlamında dosya sınırı sunucunun takviye seviyesine göre (25 / 25 / 50 / 100 MB); DM'de genel sınır.
        MAX_BYTES = upload_limit_bytes(community.strip() or None)
        if community.strip():
            from tools.communities import load as _load_community, member_role as _member_role

            doc = _load_community(community.strip())
            who = identity_from_scope(request.scope)
            if doc is None or _member_role(doc, who) is None:
                MAX_BYTES = upload_limit_bytes(None)  # üye olmayan topluluk bağlamı kullanamaz
        chunks: list[bytes] = []
        total = 0
        while True:
            chunk = await file.read(256 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_BYTES:
                raise HTTPException(status_code=413, detail=f"Dosya {MAX_BYTES // (1024 * 1024)} MB sınırını aşıyor.")
            chunks.append(chunk)
        account = identity_from_scope(request.scope)
        uploader = str(account["username"]) if account else ""
        try:
            record = await run_in_threadpool(save_attachment, file.filename or "dosya", b"".join(chunks), uploader, MAX_BYTES)
        except AttachmentError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return public_view(record)

    @app.get("/api/attachments/{attachment_id}", include_in_schema=False)
    def read_attachment(request: Request, attachment_id: str, download: int = 0) -> Response:
        from tools.attachments import load_attachment, read_blob

        record = load_attachment(attachment_id)
        payload = read_blob(record) if record else None
        if payload is None:
            raise HTTPException(status_code=404, detail="Ek bulunamadı.")
        name = str(record.get("name") or "dosya")
        # Yalnız görsel ve video satır içi gösterilir; diğer her tür (yürütülebilir, betik, sayfa dahil) indirme olarak gider.
        inline = record.get("kind") in {"image", "video"} and not download
        disposition = ("inline" if inline else "attachment") + f"; filename*=UTF-8''{quote(name)}"
        headers = {
            "Content-Disposition": disposition,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=86400",
            "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
            "Accept-Ranges": "bytes",
        }
        media = str(record.get("mime") or "application/octet-stream")
        # Video oynatıcı ileri sarma için Range ister: tek aralıklı istekler 206 ile karşılanır.
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", request.headers.get("range", "").strip())
        if match and record.get("kind") == "video" and (match.group(1) or match.group(2)):
            size = len(payload)
            if match.group(1):
                start = int(match.group(1))
                end = min(int(match.group(2)), size - 1) if match.group(2) else size - 1
            else:
                start, end = max(0, size - int(match.group(2))), size - 1
            if start >= size or start > end:
                return Response(status_code=416, headers={"Content-Range": f"bytes */{size}"})
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
            return Response(content=payload[start : end + 1], status_code=206, media_type=media, headers=headers)
        return Response(content=payload, media_type=media, headers=headers)

    @app.post("/api/knowledge/upload", response_model=KnowledgeDocument, tags=["bilgi-bankasi"], dependencies=[Depends(_private_guard)])
    async def upload_knowledge(
        file: UploadFile = File(...),
        department: str = Form("all"),
    ) -> KnowledgeDocument:
        payload = await file.read()
        try:
            saved = add_document(file.filename or "dokuman.txt", department, payload)
        except KnowledgeError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return KnowledgeDocument(**saved)

    @app.delete("/api/knowledge/{doc_id}", response_model=KnowledgeLibrary, tags=["bilgi-bankasi"], dependencies=[Depends(_private_guard)])
    def remove_knowledge(doc_id: str) -> KnowledgeLibrary:
        if not delete_document(doc_id):
            raise HTTPException(status_code=404, detail="Doküman bulunamadı.")
        return read_knowledge()

    @app.get("/api/memory", response_model=MemoryDocument, tags=["hafiza"], dependencies=[Depends(_private_guard)])
    def read_memory() -> MemoryDocument:
        return MemoryDocument(notes=[MemoryNote(**note) for note in memory_notes()])

    @app.post("/api/memory", response_model=MemoryDocument, tags=["hafiza"], dependencies=[Depends(_private_guard)])
    def create_memory(payload: MemoryCreate) -> MemoryDocument:
        add_note(payload.text)
        return MemoryDocument(notes=[MemoryNote(**note) for note in memory_notes()])

    @app.delete("/api/memory/{note_id}", response_model=MemoryDocument, tags=["hafiza"], dependencies=[Depends(_private_guard)])
    def remove_memory(note_id: str) -> MemoryDocument:
        if not delete_note(note_id):
            raise HTTPException(status_code=404, detail="Hafıza kaydı bulunamadı.")
        return MemoryDocument(notes=[MemoryNote(**note) for note in memory_notes()])

    @app.get("/api/crm", response_model=CrmDocument, tags=["crm"], dependencies=[Depends(_private_guard)])
    def read_crm() -> CrmDocument:
        body = list_opportunities()
        return CrmDocument(
            opportunities=[Opportunity(**row) for row in body["opportunities"]],
            pipeline_total=body["pipeline_total"],
            pipeline_currency=body["pipeline_currency"],
        )

    @app.post("/api/crm", response_model=Opportunity, tags=["crm"], dependencies=[Depends(_private_guard)])
    def create_crm(payload: OpportunityCreate) -> Opportunity:
        try:
            row = create_opportunity(payload.model_dump())
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return Opportunity(**row)

    @app.patch("/api/crm/{opportunity_id}", response_model=Opportunity, tags=["crm"], dependencies=[Depends(_private_guard)])
    def update_crm(opportunity_id: str, payload: OpportunityUpdate) -> Opportunity:
        try:
            row = update_opportunity(opportunity_id, payload.model_dump(exclude_unset=True))
        except LookupError as exc:
            raise HTTPException(status_code=404, detail="Fırsat bulunamadı") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        return Opportunity(**row)

    @app.delete("/api/crm/{opportunity_id}", response_model=CrmDocument, tags=["crm"], dependencies=[Depends(_private_guard)])
    def remove_crm(opportunity_id: str) -> CrmDocument:
        try:
            delete_opportunity(opportunity_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail="Fırsat bulunamadı") from exc
        return read_crm()

    @app.post("/api/export/pdf", tags=["rapor"], dependencies=[Depends(_private_guard)])
    def export_pdf(payload: PdfExportRequest) -> Response:
        document = build_proposal_pdf(payload.project_name, payload.sections.model_dump())
        filename = pdf_filename(payload.project_name)
        disposition = f"attachment; filename=\"{filename}\"; filename*=UTF-8''{quote(filename)}"
        return Response(content=document, media_type="application/pdf", headers={"Content-Disposition": disposition})

    @app.post("/api/agents/draft-email", response_model=EmailDraftResponse, tags=["ajanlar"], dependencies=[Depends(_private_guard)])
    def draft_email(payload: EmailDraftRequest) -> EmailDraftResponse:
        _require_agents()
        drafted = draft_sales_email(payload.project_name, payload.customer_profile, payload.sections.model_dump())
        return EmailDraftResponse(**drafted)

    return app


app = create_app()
