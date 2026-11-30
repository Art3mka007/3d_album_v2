from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import Settings, get_settings
from .db import Database
from .routes import auth, health, items, jobs, support
from .worker import SingleGpuWorker


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    settings = custom_settings or get_settings()
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    db = Database(settings.database_url)
    worker = SingleGpuWorker(settings=settings, db=db)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        worker.start()
        try:
            yield
        finally:
            worker.stop()

    app = FastAPI(
        title=settings.app_name,
        version="2.0.0",
        description=(
            "Сервер 3D-Альбома: регистрация (152-ФЗ), серверная сегментация фона (OpenCV GrabCut/rembg), "
            "однопоточная очередь 1 GPU (Visual Hull 3D / Meshroom -> .glb) и поддержка."
        ),
        lifespan=lifespan,
    )

    app.state.settings = settings
    app.state.db = db
    app.state.worker = worker

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_origins) if settings.cors_origins else ["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(health.router)
    app.include_router(auth.router)
    app.include_router(jobs.router)
    app.include_router(items.router)
    app.include_router(support.router)

    app.mount("/storage", StaticFiles(directory=str(settings.storage_dir)), name="storage")

    return app


app = create_app()
