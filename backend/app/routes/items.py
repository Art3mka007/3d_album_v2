from __future__ import annotations

import shutil
import uuid
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from ..auth import get_optional_user
from ..pipeline.visual_hull import STANDARD_9_ANGLES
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


@router.post("/items", response_model=ItemSchema)
async def create_local_25d_item(
    request: Request,
    title: Annotated[str, Form()],
    note: Annotated[str, Form()] = "",
    accent_hex: Annotated[str, Form()] = "#D96B43",
    source: Annotated[str, Form()] = "camera",
    item_id: Annotated[str | None, Form()] = None,
    frames: Annotated[list[UploadFile] | None, File()] = None,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> ItemSchema:
    """Persists a 2.5D showcase item (with 9 views) to server storage for cross-device sync."""
    settings = request.app.state.settings
    db = request.app.state.db
    resolved_item_id = (item_id or "").strip() or f"item-{uuid.uuid4().hex[:10]}"
    views_dir = settings.storage_dir / "items" / resolved_item_id / "views"
    views_dir.mkdir(parents=True, exist_ok=True)

    views_meta: list[dict[str, Any]] = []
    if frames:
        for idx, upload in enumerate(frames[:9]):
            out_name = f"view_{idx:02d}.png"
            dest = views_dir / out_name
            dest.write_bytes(await upload.read())
            url = f"/storage/items/{resolved_item_id}/views/{out_name}"
            yaw, tilt = STANDARD_9_ANGLES[min(idx, len(STANDARD_9_ANGLES) - 1)]
            short_label = "Сверху" if idx == 8 else f"{int(yaw)}°"
            views_meta.append(
                {
                    "step_index": idx,
                    "short_label": short_label,
                    "yaw_deg": int(yaw),
                    "tilt_deg": int(tilt),
                    "url": url,
                }
            )

    cover_url = views_meta[0]["url"] if views_meta else None
    row = db.upsert_item(
        item_id=resolved_item_id,
        user_id=user["id"] if user else None,
        title=title.strip() or "Без названия",
        note=note.strip(),
        accent_hex=accent_hex.strip() or "#D96B43",
        source=source,
        status="local_25d",
        cover_url=cover_url,
        views=views_meta,
    )
    return ItemSchema(**row)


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
    settings = request.app.state.settings
    existing = db.get_item(item_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Карточка не найдена")
    if existing.get("user_id") and (not user or existing["user_id"] != user["id"]):
        raise HTTPException(status_code=403, detail="Нет доступа к этой карточке")

    deleted = db.delete_item(item_id, user_id=user["id"] if user else None)
    if not deleted:
        raise HTTPException(status_code=404, detail="Карточка не найдена")

    # Remove stored GLB & views from disk
    glb_file = settings.storage_dir / "models" / f"{item_id}.glb"
    if glb_file.exists():
        glb_file.unlink(missing_ok=True)
    item_dir = settings.storage_dir / "items" / item_id
    if item_dir.exists():
        shutil.rmtree(item_dir, ignore_errors=True)

    return {"deleted": True}
