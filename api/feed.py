"""Sosyal akış API'si. Kurallar tools/feed.py içindedir."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from api.auth import LOCAL_USERNAME, effective_account
from tools import feed

router = APIRouter(prefix="/api/feed", tags=["akis"])


class PostBody(BaseModel):
    text: str = Field(default="", max_length=feed.MAX_TEXT)
    topic: str = Field(default="", max_length=40)
    media_url: str = Field(default="", max_length=200)
    media_kind: str = Field(default="", max_length=20)
    link_url: str = Field(default="", max_length=400)
    invite_code: str = Field(default="", max_length=40)
    community_id: str = Field(default="", max_length=24)


class CommentBody(BaseModel):
    text: str = Field(min_length=1, max_length=feed.MAX_COMMENT)


class NotesBody(BaseModel):
    text: str = Field(default="", max_length=8000)


def _user(request: Request, required: bool = True) -> str:
    account = effective_account(request.scope)
    username = str((account or {}).get("username") or "")
    if required and (not username or username == LOCAL_USERNAME):
        raise HTTPException(status_code=401, detail="Akış için giriş yapın.")
    if username == LOCAL_USERNAME:
        return ""
    return username


async def _call(func, *args):
    try:
        return await run_in_threadpool(func, *args)
    except feed.FeedError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail) from exc


def _hub():
    from api.presence import get_hub

    return get_hub()


@router.get("")
async def list_feed(
    request: Request,
    tab: str = "all",
    sort: str = "new",
    topic: str = "",
    before: str = "",
) -> dict:
    hub = _hub()
    return await _call(
        feed.list_posts,
        _user(request, required=False),
        tab,
        sort,
        topic,
        before,
        hub.online_usernames(),
    )


@router.post("")
async def create_post(body: PostBody, request: Request) -> dict:
    return await _call(
        feed.create_post,
        _user(request),
        body.text,
        body.topic,
        body.media_url,
        body.media_kind,
        body.link_url,
        body.invite_code,
        body.community_id,
    )


@router.get("/meta/suggestions")
async def suggestions(request: Request) -> dict:
    hub = _hub()
    return await _call(feed.suggestions, _user(request, required=False), hub.online_usernames())


@router.get("/meta/notes")
async def read_notes(request: Request) -> dict:
    return await _call(feed.get_notes, _user(request))


@router.put("/meta/notes")
async def write_notes(body: NotesBody, request: Request) -> dict:
    return await _call(feed.save_notes, _user(request), body.text)


@router.post("/follow/{username}")
async def follow_user(username: str, request: Request) -> dict:
    return await _call(feed.follow, _user(request), username)


@router.delete("/follow/{username}")
async def unfollow_user(username: str, request: Request) -> dict:
    return await _call(feed.unfollow, _user(request), username)


@router.post("/{post_id}/like")
async def like_post(post_id: str, request: Request) -> dict:
    return await _call(feed.toggle_like, _user(request), post_id)


@router.get("/{post_id}/comments")
async def get_comments(post_id: str, request: Request) -> dict:
    hub = _hub()
    return await _call(feed.list_comments, post_id, hub.online_usernames())


@router.post("/{post_id}/comments")
async def post_comment(post_id: str, body: CommentBody, request: Request) -> dict:
    return await _call(feed.add_comment, _user(request), post_id, body.text)


@router.post("/{post_id}/view")
async def view_post(post_id: str) -> dict:
    return await _call(feed.bump_views, post_id)
