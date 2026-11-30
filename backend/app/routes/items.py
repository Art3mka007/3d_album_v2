from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from ..schemas import ItemPatchRequest, ItemSchema

router = APIRouter(prefix="/api", tags=["items"])


@router.get("/items", response_model=list[ItemSchema])
def list_items(request: Request) -> list[ItemSchema]:
    db = request.app.state.db
    return [ItemSchema(**row) for row in db.list_items()]


@router.get("/items/{item_id}", response_model=ItemSchema)
def get_item(item_id: str, request: Request) -> ItemSchema:
    db = request.app.state.db
    row = db.get_item(item_id)
    if not row:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    return ItemSchema(**row)


@router.patch("/items/{item_id}", response_model=ItemSchema)
def patch_item(item_id: str, payload: ItemPatchRequest, request: Request) -> ItemSchema:
    db = request.app.state.db
    updated = db.update_item_metadata(
        item_id,
        title=payload.title.strip() if payload.title is not None else None,
        note=payload.note.strip() if payload.note is not None else None,
        accent_hex=payload.accent_hex,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    return ItemSchema(**updated)


@router.delete("/items/{item_id}")
def delete_item(item_id: str, request: Request) -> dict[str, bool]:
    db = request.app.state.db
    deleted = db.delete_item(item_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    return {"deleted": True}
