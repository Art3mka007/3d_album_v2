from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parents[1]
_ENV_FILE = _BACKEND_DIR / ".env"
if _ENV_FILE.exists():
    try:
        from dotenv import load_dotenv

        load_dotenv(_ENV_FILE, override=False)
    except ImportError:
        for _line in _ENV_FILE.read_text(encoding="utf-8").splitlines():
            _s = _line.strip()
            if not _s or _s.startswith("#") or "=" not in _s:
                continue
            _k, _v = _s.split("=", 1)
            os.environ.setdefault(_k.strip(), _v.strip().strip('"').strip("'"))


def _resolve_jwt_secret() -> str:
    env_secret = os.getenv("JWT_SECRET", "").strip()
    if env_secret:
        return env_secret
    secret_file = Path("./data/.jwt_secret").resolve()
    secret_file.parent.mkdir(parents=True, exist_ok=True)
    if secret_file.exists():
        stored = secret_file.read_text(encoding="utf-8").strip()
        if stored:
            return stored
    generated = secrets.token_urlsafe(48)
    secret_file.write_text(generated, encoding="utf-8")
    return generated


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

    # Auth / 152-FZ profile settings
    jwt_secret: str = _resolve_jwt_secret()
    token_ttl_hours: int = int(os.getenv("TOKEN_TTL_HOURS", "168"))
    support_invite_code: str = os.getenv("SUPPORT_INVITE_CODE", "STANKIN-SUPPORT")

    # Optional support notifications (Email SMTP / Telegram)
    smtp_host: str = os.getenv("SMTP_HOST", "")
    smtp_port: int = int(os.getenv("SMTP_PORT", "465"))
    smtp_user: str = os.getenv("SMTP_USER", "")
    smtp_password: str = os.getenv("SMTP_PASSWORD", "")
    support_notify_email: str = os.getenv("SUPPORT_NOTIFY_EMAIL", "")
    telegram_bot_token: str = os.getenv("TELEGRAM_BOT_TOKEN", "")
    telegram_chat_id: str = os.getenv("TELEGRAM_CHAT_ID", "")

    # A1 / A2 thresholds
    min_frames_for_3d: int = int(os.getenv("MIN_FRAMES_FOR_3D", "6"))
    min_video_duration_sec: float = float(os.getenv("MIN_VIDEO_DURATION_SEC", "2.0"))
    laplacian_min_variance: float = float(os.getenv("LAPLACIAN_MIN_VARIANCE", "24.0"))
    normalized_max_dim: int = int(os.getenv("NORMALIZED_MAX_DIM", "1024"))

    # A3 Meshroom Docker / Visual Hull
    meshroom_docker_image: str = os.getenv(
        "MESHROOM_DOCKER_IMAGE",
        "alicevision/meshroom:2023.3.0-av3.2.0-centos7-cuda11.3.1",
    )
    meshroom_use_gpu: bool = os.getenv("MESHROOM_USE_GPU", "true").lower() in ("1", "true", "yes")
    meshroom_timeout_sec: int = int(os.getenv("MESHROOM_TIMEOUT_SEC", "1800"))
    visual_hull_resolution: int = int(os.getenv("VISUAL_HULL_RESOLUTION", "48"))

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
