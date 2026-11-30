from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from ..auth import get_optional_user
from ..notifications import dispatch_support_notifications
from ..schemas import (
    SupportTicketCreateRequest,
    SupportTicketPatchRequest,
    SupportTicketSchema,
)

router = APIRouter(prefix="/api", tags=["support"])


@router.get("/support", response_model=list[SupportTicketSchema])
def list_support_tickets(
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> list[SupportTicketSchema]:
    db = request.app.state.db
    is_specialist = bool(user and user.get("role") == "support")
    rows = db.list_support_tickets(
        user_id=user["id"] if user else None,
        include_all=is_specialist,
    )
    return [SupportTicketSchema(**row) for row in rows]


@router.post("/support", response_model=SupportTicketSchema)
def create_support_ticket(
    payload: SupportTicketCreateRequest,
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> SupportTicketSchema:
    db = request.app.state.db
    settings = request.app.state.settings
    ticket_id = f"tkt-{uuid.uuid4().hex[:8]}"
    row = db.create_support_ticket(
        ticket_id=ticket_id,
        subject=payload.subject.strip(),
        category=payload.category,
        message=payload.message.strip(),
        item_id=payload.item_id,
        item_title=payload.item_title,
        user_id=user["id"] if user else None,
        user_email=user["email"] if user else None,
        user_name=user["name"] if user else None,
    )
    dispatch_support_notifications(row, settings)
    return SupportTicketSchema(**row)


@router.patch("/support/{ticket_id}", response_model=SupportTicketSchema)
def update_support_ticket(
    ticket_id: str,
    payload: SupportTicketPatchRequest,
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> SupportTicketSchema:
    db = request.app.state.db
    existing = db.get_support_ticket(ticket_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Обращение не найдено")
    if user and user.get("role") != "support" and existing.get("user_id") != user["id"]:
        raise HTTPException(status_code=403, detail="Отвечать может только специалист поддержки")

    row = db.update_support_ticket(
        ticket_id,
        status=payload.status,
        response=payload.response,
    )
    if not row:
        raise HTTPException(status_code=404, detail="Обращение не найдено")
    return SupportTicketSchema(**row)
