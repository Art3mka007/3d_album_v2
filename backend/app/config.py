from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    """Application settings loaded from environment variables."""

    app_name: str = "3D-Album Backend API"
    pipeline_mode: str = os.getenv("PIPELINE_MODE", "auto").lower()
    database_url: str = os.getenv("DATABASE_URL", "sqlite:///./data/album3d.db")
    storage_dir: Path = Path(os.getenv("STORAGE_DIR", "./data/storage")).resolve()
    cors_origins: tuple[str, ...] = tuple(
        origin.strip()
        for origin in os.getenv("CORS_ORIGINS", "*").split(",")
        if origin.strip()
    )

    # A1 / A2 thresholds
    min_frames_for_3d: int = int(os.getenv("MIN_FRAMES_FOR_3D", "6"))
    min_video_duration_sec: float = float(os.getenv("MIN_VIDEO_DURATION_SEC", "2.0"))
    laplacian_min_variance: float = float(os.getenv("LAPLACIAN_MIN_VARIANCE", "28.0"))
    normalized_max_dim: int = int(os.getenv("NORMALIZED_MAX_DIM", "1024"))

    # A3 Meshroom Docker
    meshroom_docker_image: str = os.getenv(
        "MESHROOM_DOCKER_IMAGE",
        "alicevision/meshroom:2023.3.0-av3.2.0-centos7-cuda11.3.1",
    )
    meshroom_use_gpu: bool = os.getenv("MESHROOM_USE_GPU", "true").lower() in ("1", "true", "yes")
    meshroom_timeout_sec: int = int(os.getenv("MESHROOM_TIMEOUT_SEC", "1800"))

    # A4 Blender headless
    blender_bin: str = os.getenv("BLENDER_BIN", "blender")
    max_target_faces: int = int(os.getenv("MAX_TARGET_FACES", "25000"))
    max_glb_size_mb: float = float(os.getenv("MAX_GLB_SIZE_MB", "15.0"))


def get_settings() -> Settings:
    settings = Settings()
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    if settings.database_url.startswith("sqlite:///"):
        db_path = Path(settings.database_url.replace("sqlite:///", "", 1))
        db_path.parent.mkdir(parents=True, exist_ok=True)
    return settings
