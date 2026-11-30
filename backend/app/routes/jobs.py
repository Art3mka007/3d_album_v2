from __future__ import annotations

import base64
import uuid
from pathlib import Path
from typing import Annotated, Any

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from ..auth import get_optional_user
from ..pipeline.background_cutout import segment_foreground_rgba
from ..schemas import JobSchema, JobSubmitResponse
from ..worker import QUALITY_PRESETS, QueuedTask

router = APIRouter(prefix="/api", tags=["jobs"])


@router.post("/cutout")
async def server_cutout_frames(
    frames: Annotated[list[UploadFile], File()],
) -> dict[str, Any]:
    """
    Fast server-side background removal (OpenCV GrabCut / rembg) returning crisp
    centered transparent RGBA PNG data URLs for 2.5D showcase mode.
    """
    if not frames:
        raise HTTPException(status_code=400, detail="Не переданы изображения для обрезки фона.")

    cleaned_data_urls: list[str] = []
    for upload in frames:
        raw_bytes = await upload.read()
        arr = np.frombuffer(raw_bytes, dtype=np.uint8)
        decoded = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
        if decoded is None:
            continue

        existing_alpha = None
        if decoded.ndim == 3 and decoded.shape[2] == 4:
            bgr = decoded[:, :, :3]
            existing_alpha = decoded[:, :, 3]
        elif decoded.ndim == 2:
            bgr = cv2.cvtColor(decoded, cv2.COLOR_GRAY2BGR)
        else:
            bgr = decoded

        bgra = segment_foreground_rgba(bgr, output_size=768, existing_alpha=existing_alpha)
        ok, png_buf = cv2.imencode(".png", bgra)
        if ok:
            b64 = base64.b64encode(png_buf.tobytes()).decode("ascii")
            cleaned_data_urls.append(f"data:image/png;base64,{b64}")

    return {"count": len(cleaned_data_urls), "frames": cleaned_data_urls}


@router.post("/jobs", response_model=JobSubmitResponse)
async def submit_reconstruction_job(
    request: Request,
    title: Annotated[str, Form()],
    note: Annotated[str, Form()] = "",
    accent_hex: Annotated[str, Form()] = "#D96B43",
    source: Annotated[str, Form()] = "camera",
    quality_preset: Annotated[str, Form()] = "standard",
    item_id: Annotated[str | None, Form()] = None,
    video: Annotated[UploadFile | None, File()] = None,
    frames: Annotated[list[UploadFile] | None, File()] = None,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> JobSubmitResponse:
    settings = request.app.state.settings
    db = request.app.state.db
    worker = request.app.state.worker

    if not video and not frames:
        raise HTTPException(
            status_code=400,
            detail="Не передано ни видео, ни набор кадров для реконструкции.",
        )

    preset_key = quality_preset if quality_preset in QUALITY_PRESETS else "standard"
    resolved_item_id = (item_id or "").strip() or f"item-{uuid.uuid4().hex[:10]}"
    job_id = f"job-{uuid.uuid4().hex[:10]}"
    work_dir = settings.storage_dir / "jobs" / job_id
    raw_dir = work_dir / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)

    if video is not None:
        ext = Path(video.filename or "capture.mp4").suffix or ".mp4"
        dest = raw_dir / f"input{ext}"
        content = await video.read()
        dest.write_bytes(content)

    if frames:
        for idx, upload in enumerate(frames):
            ext = Path(upload.filename or f"frame_{idx}.png").suffix or ".png"
            dest = raw_dir / f"upload_{idx:04d}{ext}"
            content = await upload.read()
            dest.write_bytes(content)

    user_id = user["id"] if user else None

    db.upsert_item(
        item_id=resolved_item_id,
        user_id=user_id,
        title=title.strip() or "Без названия",
        note=note.strip(),
        accent_hex=accent_hex.strip() or "#D96B43",
        source=source,
        status="processing",
        job_id=job_id,
    )

    task = QueuedTask(
        job_id=job_id,
        item_id=resolved_item_id,
        user_id=user_id,
        accent_hex=accent_hex.strip() or "#D96B43",
        work_dir=work_dir,
        quality_preset=preset_key,
    )
    queue_pos = worker.enqueue(task)
    job_row = db.create_job(
        job_id=job_id,
        item_id=resolved_item_id,
        work_dir=str(work_dir),
        queue_position=queue_pos,
        user_id=user_id,
        quality_preset=preset_key,
    )

    return JobSubmitResponse(
        item_id=resolved_item_id,
        job=JobSchema(**job_row),
    )


@router.get("/jobs/{job_id}", response_model=JobSchema)
def get_job_status(
    job_id: str,
    request: Request,
    user: dict[str, Any] | None = Depends(get_optional_user),
) -> JobSchema:
    db = request.app.state.db
    row = db.get_job(job_id)
    if not row:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    if row.get("user_id") and (not user or row["user_id"] != user["id"]):
        raise HTTPException(status_code=403, detail="Нет доступа к задаче")
    return JobSchema(**row)
