from __future__ import annotations

from fastapi import APIRouter, Request

from ..pipeline.background_cutout import is_rembg_available
from ..pipeline.photogrammetry import is_docker_available
from ..schemas import HealthResponse
from ..worker import detect_gpu_available

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health", response_model=HealthResponse)
def health_check(request: Request) -> HealthResponse:
    worker = request.app.state.worker
    settings = request.app.state.settings
    queue_len, active_job_id = worker.status_snapshot()
    cutout_engine = "rembg_u2net" if is_rembg_available() else "opencv_grabcut_multicue"
    recon_engine = (
        "meshroom_docker"
        if (settings.pipeline_mode == "meshroom_docker" and is_docker_available())
        else "visual_hull_3d"
    )
    return HealthResponse(
        status="ok",
        single_worker=True,
        queue_length=queue_len,
        active_job_id=active_job_id,
        pipeline_mode=settings.pipeline_mode,
        gpu_available=detect_gpu_available(settings),
        cutout_engine=cutout_engine,
        reconstruction_engine=recon_engine,
    )
