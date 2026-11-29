"""Destek talebi / geri bildirim API."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from api.auth import effective_account
from tools import support as store

router = APIRouter(prefix="/api/support", tags=["destek"])


class TicketBody(BaseModel):
    kind: str = Field(default="support", max_length=20)
    title: str = Field(default="", max_length=120)
    body: str = Field(default="", max_length=4000)
    screenshot: str = Field(default="", max_length=500000)


def _username(request: Request) -> str:
    account = effective_account(request.scope) or {}
    username = str(account.get("username") or "").strip()
    if not username:
        raise HTTPException(status_code=401, detail="Giriş gerekli.")
    return username


@router.get("/tickets")
async def tickets(request: Request) -> dict:
    return {"tickets": store.list_tickets(_username(request))}


@router.post("/tickets")
async def create_ticket(body: TicketBody, request: Request) -> dict:
    try:
        return store.create_ticket(
            _username(request),
            kind=body.kind,
            title=body.title,
            body=body.body,
            screenshot=body.screenshot,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
