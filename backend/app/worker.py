from __future__ import annotations

import queue
import shutil
import threading
from dataclasses import dataclass
from pathlib import Path

from .config import Settings
from .db import Database
from .pipeline.blender_optimizer import optimize_and_export_a4
from .pipeline.frame_extractor import extract_frames_a1
from .pipeline.photogrammetry import is_docker_available, run_meshroom_a3
from .pipeline.quality_filter import filter_and_normalize_a2
from .pipeline.visual_hull import STANDARD_9_ANGLES


@dataclass(frozen=True)
class QueuedTask:
    job_id: str
    item_id: str
    user_id: str | None
    accent_hex: str
    work_dir: Path


class SingleGpuWorker:
    """
    Single-threaded FIFO background queue worker.
    Guarantees strictly 1 reconstruction job executes at any time on a single-GPU host.
    """

    def __init__(self, *, settings: Settings, db: Database) -> None:
        self.settings = settings
        self.db = db
        self._queue: queue.Queue[QueuedTask | None] = queue.Queue()
        self._pending_ids: list[str] = []
        self._active_job_id: str | None = None
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._running = False

    def start(self) -> None:
        with self._lock:
            if self._running:
                return
            self._running = True
            self._thread = threading.Thread(
                target=self._run_loop,
                name="single-gpu-reconstruction-worker",
                daemon=True,
            )
            self._thread.start()

    def stop(self) -> None:
        with self._lock:
            if not self._running:
                return
            self._running = False
            self._queue.put(None)
        if self._thread:
            self._thread.join(timeout=3.0)

    def enqueue(self, task: QueuedTask) -> int:
        with self._lock:
            self._pending_ids.append(task.job_id)
            position = len(self._pending_ids) + (1 if self._active_job_id else 0)
            self._queue.put(task)
            return position

    def status_snapshot(self) -> tuple[int, str | None]:
        with self._lock:
            return (len(self._pending_ids), self._active_job_id)

    def _run_loop(self) -> None:
        while self._running:
            task = self._queue.get()
            if task is None:
                self._queue.task_done()
                break

            with self._lock:
                if task.job_id in self._pending_ids:
                    self._pending_ids.remove(task.job_id)
                self._active_job_id = task.job_id

            try:
                self.process_job_sync(task)
            except Exception as exc:
                self.db.update_job(
                    task.job_id,
                    stage="failed",
                    progress=0,
                    stage_label="Ошибка серверной обработки",
                    error_message=str(exc),
                )
                self.db.update_item_pipeline_result(
                    task.item_id,
                    status="needs_reshoot",
                    quality_issues=[
                        {
                            "code": "reconstruction_error",
                            "severity": "error",
                            "message": f"Внутренняя ошибка конвейера: {exc}",
                            "recommendation": "Проверьте исходный файл или обратитесь в поддержку.",
                        }
                    ],
                )
            finally:
                with self._lock:
                    self._active_job_id = None
                self._queue.task_done()

    def process_job_sync(self, task: QueuedTask) -> None:
        """Executes A1 -> A2 (with server cutout) -> A3 (Meshroom / Visual Hull 3D) -> A4 -> A5."""
        raw_dir = task.work_dir / "raw"
        extracted_dir = task.work_dir / "extracted"
        prepared_dir = task.work_dir / "prepared"
        cutout_dir = task.work_dir / "cutouts"
        meshroom_dir = task.work_dir / "meshroom"
        models_dir = self.settings.storage_dir / "models"
        models_dir.mkdir(parents=True, exist_ok=True)
        item_views_dir = self.settings.storage_dir / "items" / task.item_id / "views"
        item_views_dir.mkdir(parents=True, exist_ok=True)

        # A1: Frame extraction & object presence
        self.db.update_job(
            task.job_id,
            stage="extracting_frames",
            progress=18,
            stage_label="A1: Извлечение и проверка кадров (FFmpeg)...",
        )
        a1 = extract_frames_a1(
            raw_dir=raw_dir,
            extracted_dir=extracted_dir,
            min_frames_for_3d=self.settings.min_frames_for_3d,
            min_video_duration_sec=self.settings.min_video_duration_sec,
        )
        if not a1.ok:
            self.db.update_job(
                task.job_id,
                stage="needs_reshoot",
                progress=18,
                stage_label="Замечания к исходной съёмке (этап A1)",
                issues=a1.issues,
                error_message="Недостаточно пригодных кадров для 3D-реконструкции.",
            )
            self.db.update_item_pipeline_result(
                task.item_id,
                status="needs_reshoot",
                quality_issues=a1.issues,
            )
            return

        # A2: OpenCV sharpness filtering + server-side foreground cutout (GrabCut / rembg)
        self.db.update_job(
            task.job_id,
            stage="filtering_quality",
            progress=42,
            stage_label="A2: Серверная обрезка фона и контроль резкости (OpenCV)...",
        )
        a2 = filter_and_normalize_a2(
            frame_paths=a1.frame_paths,
            prepared_dir=prepared_dir,
            cutout_dir=cutout_dir,
            min_sharpness_variance=self.settings.laplacian_min_variance,
            min_required_frames=self.settings.min_frames_for_3d,
            max_dim=self.settings.normalized_max_dim,
        )
        if not a2.ok:
            self.db.update_job(
                task.job_id,
                stage="needs_reshoot",
                progress=42,
                stage_label="Замечания к резкости кадров (этап A2)",
                issues=a2.issues,
                error_message="Слишком много смазанных кадров.",
            )
            self.db.update_item_pipeline_result(
                task.item_id,
                status="needs_reshoot",
                quality_issues=a2.issues,
            )
            return

        # Publish up to 9 evenly sampled server-cutout views for crisp 2.5D showcase & sync
        published_views, cutout_urls = _publish_cutout_views(
            cutout_paths=a2.cutout_frames,
            dest_dir=item_views_dir,
            item_id=task.item_id,
        )

        # A3: 3D Reconstruction (Meshroom GPU Docker or Multi-View Visual Hull 3D)
        self.db.update_job(
            task.job_id,
            stage="reconstructing",
            progress=68,
            stage_label="A3: Объёмная 3D-реконструкция (Meshroom / Visual Hull)...",
            cutout_urls=cutout_urls,
        )
        a3 = run_meshroom_a3(
            prepared_dir=prepared_dir,
            cutout_frames=a2.cutout_frames,
            meshroom_out_dir=meshroom_dir,
            pipeline_mode=self.settings.pipeline_mode,
            docker_image=self.settings.meshroom_docker_image,
            use_gpu=self.settings.meshroom_use_gpu,
            timeout_sec=self.settings.meshroom_timeout_sec,
            visual_hull_resolution=self.settings.visual_hull_resolution,
        )
        if not a3.ok or a3.obj_path is None:
            self.db.update_job(
                task.job_id,
                stage="failed",
                progress=68,
                stage_label="Ошибка 3D-реконструкции (этап A3)",
                cutout_urls=cutout_urls,
                error_message=a3.log or "Не удалось построить 3D-сетку.",
            )
            self.db.update_item_pipeline_result(
                task.item_id,
                status="needs_reshoot",
                cover_url=cutout_urls[0] if cutout_urls else None,
                views=published_views,
            )
            return

        # A4: Blender headless optimization / glTF 2.0 .glb export
        self.db.update_job(
            task.job_id,
            stage="optimizing_glb",
            progress=88,
            stage_label="A4: Оптимизация сетки и экспорт .glb...",
            cutout_urls=cutout_urls,
        )
        glb_filename = f"{task.item_id}.glb"
        output_glb = models_dir / glb_filename
        a4 = optimize_and_export_a4(
            obj_path=a3.obj_path,
            output_glb=output_glb,
            visual_hull_mesh=a3.visual_hull_mesh,
            blender_bin=self.settings.blender_bin,
            max_target_faces=self.settings.max_target_faces,
            max_glb_size_mb=self.settings.max_glb_size_mb,
        )
        if not a4.ok or a4.glb_path is None:
            self.db.update_job(
                task.job_id,
                stage="failed",
                progress=88,
                stage_label="Ошибка оптимизации GLB (этап A4)",
                cutout_urls=cutout_urls,
                error_message=a4.log or "Не удалось экспортировать .glb.",
            )
            self.db.update_item_pipeline_result(
                task.item_id,
                status="needs_reshoot",
                cover_url=cutout_urls[0] if cutout_urls else None,
                views=published_views,
            )
            return

        # A5: Persist final GLB URL + server-cutout views & mark item ready
        glb_url = f"/storage/models/{glb_filename}"
        self.db.update_item_pipeline_result(
            task.item_id,
            status="ready_3d",
            glb_url=glb_url,
            cover_url=cutout_urls[0] if cutout_urls else None,
            views=published_views,
            quality_issues=[],
        )
        self.db.update_job(
            task.job_id,
            stage="completed",
            progress=100,
            stage_label="Готово: 3D-модель GLB и вырезанные ракурсы сохранены",
            glb_url=glb_url,
            cutout_urls=cutout_urls,
            issues=[],
        )


def _publish_cutout_views(
    *,
    cutout_paths: list[Path],
    dest_dir: Path,
    item_id: str,
) -> tuple[list[dict], list[str]]:
    if not cutout_paths:
        return [], []

    n = len(cutout_paths)
    views_meta: list[dict] = []
    urls: list[str] = []

    if n == 9:
        selected = cutout_paths
    else:
        selected = [
            cutout_paths[min(n - 1, int(round((i / 8.0) * (n - 1))))]
            for i in range(9)
        ]

    for idx, src in enumerate(selected):
        out_name = f"view_{idx:02d}.png"
        dst = dest_dir / out_name
        shutil.copy2(src, dst)
        url = f"/storage/items/{item_id}/views/{out_name}"
        yaw, tilt = STANDARD_9_ANGLES[idx]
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
        urls.append(url)

    return views_meta, urls


def detect_gpu_available(settings: Settings) -> bool:
    if shutil.which("nvidia-smi") is not None:
        return True
    if settings.pipeline_mode == "meshroom_docker" and is_docker_available():
        return True
    return False
