from __future__ import annotations

import uuid

from fastapi import APIRouter, HTTPException, Request

from ..schemas import (
    SupportTicketCreateRequest,
    SupportTicketPatchRequest,
    SupportTicketSchema,
)

router = APIRouter(prefix="/api", tags=["support"])


@router.get("/support", response_model=list[SupportTicketSchema])
def list_support_tickets(request: Request) -> list[SupportTicketSchema]:
    db = request.app.state.db
    return [SupportTicketSchema(**row) for row in db.list_support_tickets()]


@router.post("/support", response_model=SupportTicketSchema)
def create_support_ticket(
    payload: SupportTicketCreateRequest,
    request: Request,
) -> SupportTicketSchema:
    db = request.app.state.db
    ticket_id = f"tkt-{uuid.uuid4().hex[:8]}"
    row = db.create_support_ticket(
        ticket_id=ticket_id,
        subject=payload.subject.strip(),
        category=payload.category,
        message=payload.message.strip(),
        item_id=payload.item_id,
        item_title=payload.item_title,
    )
    return SupportTicketSchema(**row)


@router.patch("/support/{ticket_id}", response_model=SupportTicketSchema)
def update_support_ticket(
    ticket_id: str,
    payload: SupportTicketPatchRequest,
    request: Request,
) -> SupportTicketSchema:
    db = request.app.state.db
    row = db.update_support_ticket(
        ticket_id,
        status=payload.status,
        response=payload.response,
    )
    if not row:
        raise HTTPException(status_code=404, detail="Обращение не найдено")
    return SupportTicketSchema(**row)
