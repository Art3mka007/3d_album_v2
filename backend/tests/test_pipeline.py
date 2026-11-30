from __future__ import annotations

import json
import struct
import sys
from pathlib import Path

import cv2
import numpy as np

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import Settings
from app.db import Database
from app.pipeline.frame_extractor import extract_frames_a1
from app.pipeline.glb_builder import build_textured_showcase_glb
from app.pipeline.quality_filter import filter_and_normalize_a2
from app.worker import QueuedTask, SingleGpuWorker


def _make_sharp_image(path: Path, seed: int = 0) -> None:
    img = np.full((256, 256, 3), 235, dtype=np.uint8)
    cv2.rectangle(img, (48 + seed, 48), (208, 208), (67, 107, 217), -1)
    cv2.circle(img, (128, 128), 36, (30, 30, 30), 4)
    cv2.line(img, (60, 128), (196, 128), (255, 255, 255), 3)
    cv2.imwrite(str(path), img)


def _make_blurry_image(path: Path) -> None:
    img = np.full((256, 256, 3), 120, dtype=np.uint8)
    cv2.rectangle(img, (80, 80), (176, 176), (135, 135, 135), -1)
    blurred = cv2.GaussianBlur(img, (51, 51), 18)
    cv2.imwrite(str(path), blurred)


def test_a1_a2_rejects_insufficient_or_blurry_frames(tmp_path: Path) -> None:
    raw_dir = tmp_path / "raw"
    raw_dir.mkdir()
    for i in range(3):
        _make_sharp_image(raw_dir / f"img_{i}.png", seed=i)

    a1 = extract_frames_a1(
        raw_dir=raw_dir,
        extracted_dir=tmp_path / "extracted",
        min_frames_for_3d=6,
    )
    assert not a1.ok
    assert a1.issues[0]["code"] == "insufficient_frames"

    blurry_paths: list[Path] = []
    for i in range(6):
        p = raw_dir / f"blur_{i}.png"
        _make_blurry_image(p)
        blurry_paths.append(p)

    a2 = filter_and_normalize_a2(
        frame_paths=blurry_paths,
        prepared_dir=tmp_path / "prepared",
        min_sharpness_variance=28.0,
        min_required_frames=6,
    )
    assert not a2.ok
    assert a2.issues[0]["code"] == "blurry_frames"
    assert a2.passport_path and a2.passport_path.exists()


def test_glb_builder_produces_valid_gltf2_binary(tmp_path: Path) -> None:
    tex = tmp_path / "front.png"
    _make_sharp_image(tex)
    glb_out = tmp_path / "model.glb"

    build_textured_showcase_glb(output_glb=glb_out, front_texture_path=tex, accent_hex="#D96B43")
    raw = glb_out.read_bytes()

    magic, version, total_len = struct.unpack_from("<III", raw, 0)
    assert magic == 0x46546C67  # b"glTF"
    assert version == 2
    assert total_len == len(raw)

    json_len, json_type = struct.unpack_from("<II", raw, 12)
    assert json_type == 0x4E4F534A  # b"JSON"
    gltf_json = json.loads(raw[20 : 20 + json_len].decode("utf-8"))
    assert gltf_json["asset"]["version"] == "2.0"
    assert len(gltf_json["images"]) == 1


def test_single_gpu_worker_end_to_end_and_support_db(tmp_path: Path) -> None:
    storage_dir = tmp_path / "storage"
    db_path = tmp_path / "test.db"
    settings = Settings(
        pipeline_mode="demo_glb",
        database_url=f"sqlite:///{db_path}",
        storage_dir=storage_dir,
        min_frames_for_3d=6,
    )
    db = Database(settings.database_url)
    worker = SingleGpuWorker(settings=settings, db=db)

    work_dir = storage_dir / "jobs" / "job-1"
    raw_dir = work_dir / "raw"
    raw_dir.mkdir(parents=True)
    for i in range(6):
        _make_sharp_image(raw_dir / f"shot_{i}.png", seed=i * 2)

    db.upsert_item(
        item_id="item-1",
        title="Тестовая кружка",
        note="Описание",
        accent_hex="#D96B43",
        source="photos",
        status="processing",
        job_id="job-1",
    )
    db.create_job(job_id="job-1", item_id="item-1", work_dir=str(work_dir), queue_position=1)

    worker.process_job_sync(
        QueuedTask(job_id="job-1", item_id="item-1", accent_hex="#D96B43", work_dir=work_dir)
    )

    job = db.get_job("job-1")
    item = db.get_item("item-1")
    assert job is not None and job["stage"] == "completed"
    assert job["progress"] == 100
    assert item is not None and item["status"] == "ready_3d"
    assert (storage_dir / "models" / "item-1.glb").exists()

    # Verify item update & support ticket persistence
    updated = db.update_item_metadata("item-1", title="Новое название", note="Новое описание")
    assert updated is not None and updated["title"] == "Новое название"

    ticket = db.create_support_ticket(
        ticket_id="tkt-1",
        subject="Проверка поддержки",
        category="other",
        message="Тестовое обращение",
        item_id="item-1",
        item_title="Новое название",
    )
    assert ticket["status"] == "open"
    resolved = db.update_support_ticket("tkt-1", status="resolved", response="Готово")
    assert resolved is not None and resolved["status"] == "resolved"
