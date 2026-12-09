"""Üniversite kataloğu API'si."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool

from api.auth import LOCAL_USERNAME, effective_account, has_private_access
from tools import universities as store
from tools.attachments import AttachmentError, public_view, save_attachment

SOON_DETAIL = "Üniversite bölümü yakında açılıyor."


def _access_guard(request: Request) -> None:
    """Bölüm henüz herkese açık değil: yalnız kurucu ve kurucunun izin verdiği üyeler (diğerleri "yakında" görür)."""
    account = effective_account(request.scope)
    if account is None:
        raise HTTPException(status_code=401, detail="Giriş gerekli.")
    if not has_private_access(account):
        raise HTTPException(status_code=403, detail=SOON_DETAIL)


router = APIRouter(prefix="/api", tags=["universiteler"], dependencies=[Depends(_access_guard)])


def _user(request: Request, required: bool = True) -> str:
    account = effective_account(request.scope)
    username = str((account or {}).get("username") or "")
    if required and (not username or username == LOCAL_USERNAME):
        raise HTTPException(status_code=401, detail="Giriş gerekli.")
    if username == LOCAL_USERNAME:
        return ""
    return username


async def _call(func, *args, **kwargs):
    try:
        if kwargs:
            return await run_in_threadpool(lambda: func(*args, **kwargs))
        return await run_in_threadpool(func, *args)
    except store.UniversityError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


def _kbu_slug(slug: str) -> None:
    if slug not in (store.KBU_SLUG, "karabuk", "kbü", "kbu"):
        raise HTTPException(status_code=400, detail="Yalnız Karabük Üniversitesi senkronize edilir.")


@router.get("/universities")
async def list_universities() -> dict:
    return await _call(store.list_universities)


@router.get("/universities/{slug}")
async def get_university(slug: str) -> dict:
    return await _call(store.get_university, slug)


@router.get("/universities/{slug}/professors")
async def list_professors(
    slug: str,
    department_id: str = "",
    q: str = "",
    limit: int = 60,
    offset: int = 0,
) -> dict:
    return await _call(store.list_professors, slug, department_id, q, limit, offset)


@router.get("/professors/{professor_id}/materials")
async def list_materials(professor_id: str, type: str = "") -> dict:
    return await _call(store.list_materials, professor_id, type)


@router.post("/professors/{professor_id}/materials")
async def create_material(
    professor_id: str,
    request: Request,
    file: UploadFile = File(...),
    course_name: str = Form(""),
    material_type: str = Form("not"),
    exam_term: str = Form("Genel"),
    academic_year: str = Form(""),
    title: str = Form(""),
) -> dict:
    username = _user(request)
    payload = await file.read()
    try:
        record = await run_in_threadpool(save_attachment, file.filename or "dosya", payload, username)
    except AttachmentError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    view = public_view(record)
    return await _call(
        store.create_material,
        professor_id,
        uploader_id=username,
        course_name=course_name,
        material_type=material_type,
        exam_term=exam_term,
        academic_year=academic_year,
        title=title or course_name or (file.filename or "Materyal"),
        file_url=view["url"],
    )


@router.post("/materials/{material_id}/upvote")
async def upvote_material(material_id: str, request: Request) -> dict:
    return await _call(store.upvote_material, material_id, _user(request))


@router.post("/materials/{material_id}/download")
async def download_material(material_id: str) -> dict:
    return await _call(store.bump_download, material_id)


@router.get("/universities/{slug}/sync-status")
async def sync_status(slug: str) -> dict:
    _kbu_slug(slug)
    status = await _call(store.sync_status)
    status.setdefault("status", "idle")
    return status


@router.post("/universities/{slug}/sync")
@router.post("/universities/{slug}/sync-kbü")
@router.post("/universities/{slug}/sync-kbu")
async def sync_university(slug: str, request: Request) -> dict:
    # Giriş yeterli; ayrı thread'de çalışır (BackgroundTasks içinde asyncio.run patlamasın).
    _user(request, required=False)
    _kbu_slug(slug)
    return await _call(store.start_kbu_sync)
