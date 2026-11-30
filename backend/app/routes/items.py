from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from ..auth import get_optional_user
from ..schemas import ItemPatchRequest, ItemSchema

router = APIRouter(prefix="/api", tags=["items"])


@router.get("/items", response_model=list[ItemSchema])
def list_items(
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> list[ItemSchema]:
    db = request.app.state.db
    user_id = user["id"] if user else None
    return [ItemSchema(**row) for row in db.list_items(user_id=user_id)]


@router.get("/items/{item_id}", response_model=ItemSchema)
def get_item(
    item_id: str,
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> ItemSchema:
    db = request.app.state.db
    row = db.get_item(item_id)
    if not row:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    if row.get("user_id") and (not user or row["user_id"] != user["id"]):
        raise HTTPException(status_code=403, detail="Нет доступа к этой карточке")
    return ItemSchema(**row)


@router.patch("/items/{item_id}", response_model=ItemSchema)
def patch_item(
    item_id: str,
    payload: ItemPatchRequest,
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> ItemSchema:
    db = request.app.state.db
    existing = db.get_item(item_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    if existing.get("user_id") and (not user or existing["user_id"] != user["id"]):
        raise HTTPException(status_code=403, detail="Нет доступа к этой карточке")

    updated = db.update_item_metadata(
        item_id,
        title=payload.title.strip() if payload.title is not None else None,
        note=payload.note.strip() if payload.note is not None else None,
        accent_hex=payload.accent_hex,
        user_id=user["id"] if user else None,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    return ItemSchema(**updated)


@router.delete("/items/{item_id}")
def delete_item(
    item_id: str,
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> dict[str, bool]:
    db = request.app.state.db
    existing = db.get_item(item_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    if existing.get("user_id") and (not user or existing["user_id"] != user["id"]):
        raise HTTPException(status_code=403, detail="Нет доступа к этой карточке")

    deleted = db.delete_item(item_id, user_id=user["id"] if user else None)
    if not deleted:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    return {"deleted": True}
