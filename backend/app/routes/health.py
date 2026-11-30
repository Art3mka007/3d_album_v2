from __future__ import annotations

from fastapi import APIRouter, Request

from ..schemas import HealthResponse
from ..worker import detect_gpu_available

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health", response_model=HealthResponse)
def health_check(request: Request) -> HealthResponse:
    worker = request.app.state.worker
    settings = request.app.state.settings
    queue_len, active_job_id = worker.status_snapshot()
    return HealthResponse(
        status="ok",
        single_worker=True,
        queue_length=queue_len,
        active_job_id=active_job_id,
        pipeline_mode=settings.pipeline_mode,
        gpu_available=detect_gpu_available(settings),
    )
