from __future__ import annotations

import uuid
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

from ..schemas import JobSchema, JobSubmitResponse
from ..worker import QueuedTask

router = APIRouter(prefix="/api", tags=["jobs"])


@router.post("/jobs", response_model=JobSubmitResponse)
async def submit_reconstruction_job(
    request: Request,
    title: Annotated[str, Form()],
    note: Annotated[str, Form()] = "",
    accent_hex: Annotated[str, Form()] = "#D96B43",
    source: Annotated[str, Form()] = "camera",
    item_id: Annotated[str | None, Form()] = None,
    video: Annotated[UploadFile | None, File()] = None,
    frames: Annotated[list[UploadFile] | None, File()] = None,
) -> JobSubmitResponse:
    settings = request.app.state.settings
    db = request.app.state.db
    worker = request.app.state.worker

    if not video and not frames:
        raise HTTPException(
            status_code=400,
            detail="Не передано ни видео, ни набор кадров для реконструкции.",
        )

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

    db.upsert_item(
        item_id=resolved_item_id,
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
        accent_hex=accent_hex.strip() or "#D96B43",
        work_dir=work_dir,
    )
    queue_pos = worker.enqueue(task)
    job_row = db.create_job(
        job_id=job_id,
        item_id=resolved_item_id,
        work_dir=str(work_dir),
        queue_position=queue_pos,
    )

    return JobSubmitResponse(
        item_id=resolved_item_id,
        job=JobSchema(**job_row),
    )


@router.get("/jobs/{job_id}", response_model=JobSchema)
def get_job_status(job_id: str, request: Request) -> JobSchema:
    db = request.app.state.db
    row = db.get_job(job_id)
    if not row:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    return JobSchema(**row)
