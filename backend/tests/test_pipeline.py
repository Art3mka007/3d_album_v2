from __future__ import annotations

import json
import struct
import sys
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np
import pytest
from fastapi import HTTPException

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.auth import decode_access_token
from app.config import Settings
from app.db import Database
from app.main import create_app
from app.pipeline.background_cutout import segment_foreground_rgba
from app.pipeline.frame_extractor import extract_frames_a1
from app.pipeline.glb_builder import build_mesh_glb
from app.pipeline.quality_filter import filter_and_normalize_a2
from app.pipeline.visual_hull import reconstruct_visual_hull_mesh
from app.routes.auth import delete_me, login, register
from app.routes.items import list_items, patch_item
from app.routes.support import create_support_ticket, list_support_tickets, update_support_ticket
from app.schemas import (
    ItemPatchRequest,
    LoginRequest,
    RegisterRequest,
    SupportTicketCreateRequest,
    SupportTicketPatchRequest,
)
from app.worker import QueuedTask, SingleGpuWorker


def _make_object_photo(path: Path, radius: int = 62) -> None:
    """Draws a textured warm-colored mug-like object on a wooden tabletop background."""
    img = np.full((256, 256, 3), (188, 200, 212), dtype=np.uint8)
    for y in range(0, 256, 12):
        cv2.line(img, (0, y), (255, y), (176, 189, 202), 1)
    cv2.circle(img, (128, 128), radius, (67, 107, 217), -1)
    cv2.rectangle(
        img,
        (128 - radius // 2, 128 - radius // 2),
        (128 + radius // 2, 128 + radius // 2),
        (45, 70, 180),
        -1,
    )
    cv2.circle(img, (128, 128), 18, (30, 30, 30), 3)
    cv2.imwrite(str(path), img)


def _make_blurry_image(path: Path) -> None:
    img = np.full((256, 256, 3), 120, dtype=np.uint8)
    cv2.rectangle(img, (80, 80), (176, 176), (135, 135, 135), -1)
    blurred = cv2.GaussianBlur(img, (51, 51), 18)
    cv2.imwrite(str(path), blurred)


def test_server_background_cutout_and_visual_hull_glb(tmp_path: Path) -> None:
    cutout_paths: list[Path] = []
    for i in range(9):
        raw_path = tmp_path / f"raw_{i}.png"
        _make_object_photo(raw_path, radius=58)
        bgr = cv2.imread(str(raw_path))
        bgra = segment_foreground_rgba(bgr, output_size=256)
        assert bgra[4, 4, 3] == 0
        assert bgra[128, 128, 3] > 200
        out_cutout = tmp_path / f"cutout_{i}.png"
        cv2.imwrite(str(out_cutout), bgra)
        cutout_paths.append(out_cutout)

    mesh = reconstruct_visual_hull_mesh(cutout_paths, grid_res=28)
    assert len(mesh.positions) > 100
    assert len(mesh.indices) > 100

    glb_out = tmp_path / "visual_hull.glb"
    build_mesh_glb(mesh=mesh, output_glb=glb_out)
    raw = glb_out.read_bytes()

    magic, version, total_len = struct.unpack_from("<III", raw, 0)
    assert magic == 0x46546C67
    assert version == 2
    assert total_len == len(raw)

    json_len, json_type = struct.unpack_from("<II", raw, 12)
    assert json_type == 0x4E4F534A
    gltf_json = json.loads(raw[20 : 20 + json_len].decode("utf-8"))
    attrs = gltf_json["meshes"][0]["primitives"][0]["attributes"]
    assert "POSITION" in attrs and "NORMAL" in attrs and "COLOR_0" in attrs


def test_a1_a2_rejects_insufficient_or_blurry_frames(tmp_path: Path) -> None:
    raw_dir = tmp_path / "raw"
    raw_dir.mkdir()
    for i in range(3):
        _make_object_photo(raw_dir / f"img_{i}.png")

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
        min_sharpness_variance=24.0,
        min_required_frames=6,
    )
    assert not a2.ok
    assert a2.issues[0]["code"] == "blurry_frames"
    assert a2.passport_path and a2.passport_path.exists()


def test_auth_isolation_and_full_pipeline(tmp_path: Path) -> None:
    storage_dir = tmp_path / "storage"
    db_path = tmp_path / "api_test.db"
    settings = Settings(
        pipeline_mode="auto",
        database_url=f"sqlite:///{db_path}",
        storage_dir=storage_dir,
        jwt_secret="test-secret-key",
        support_invite_code="TEST-SUP",
        min_frames_for_3d=6,
        visual_hull_resolution=24,
    )
    app = create_app(settings)
    fake_req = SimpleNamespace(app=app)
    db: Database = app.state.db
    worker: SingleGpuWorker = app.state.worker

    # 1. Registration requires 152-FZ consent
    with pytest.raises(HTTPException) as exc:
        register(
            RegisterRequest(
                email="user@example.com",
                password="password123",
                name="Артём",
                consent_152fz=False,
            ),
            fake_req,  # type: ignore[arg-type]
        )
    assert exc.value.status_code == 400

    # 2. Register user, second user, and support specialist
    reg_user = register(
        RegisterRequest(
            email="user@example.com",
            password="password123",
            name="Артём",
            consent_152fz=True,
        ),
        fake_req,  # type: ignore[arg-type]
    )
    payload = decode_access_token(reg_user.access_token, settings.jwt_secret)
    assert payload is not None and payload["sub"] == reg_user.user.id

    login_res = login(LoginRequest(email="user@example.com", password="password123"), fake_req)  # type: ignore[arg-type]
    assert login_res.user.email == "user@example.com"

    reg_other = register(
        RegisterRequest(
            email="other@example.com",
            password="password123",
            name="Николай",
            consent_152fz=True,
        ),
        fake_req,  # type: ignore[arg-type]
    )
    reg_sup = register(
        RegisterRequest(
            email="support@example.com",
            password="password123",
            name="Специалист",
            consent_152fz=True,
            support_code="TEST-SUP",
        ),
        fake_req,  # type: ignore[arg-type]
    )
    assert reg_sup.user.role == "support"

    user_row = db.get_user_by_id(reg_user.user.id)
    other_row = db.get_user_by_id(reg_other.user.id)
    sup_row = db.get_user_by_id(reg_sup.user.id)

    # 3. Full worker job A1->A4->A5
    work_dir = storage_dir / "jobs" / "job-u1"
    raw_dir = work_dir / "raw"
    raw_dir.mkdir(parents=True)
    for i in range(6):
        _make_object_photo(raw_dir / f"shot_{i}.png")

    db.upsert_item(
        item_id="item-u1",
        user_id=reg_user.user.id,
        title="Моя ваза",
        note="Тест",
        accent_hex="#D96B43",
        source="photos",
        status="processing",
        job_id="job-u1",
    )
    db.create_job(
        job_id="job-u1",
        item_id="item-u1",
        work_dir=str(work_dir),
        queue_position=1,
        user_id=reg_user.user.id,
        quality_preset="fast",
    )
    worker.process_job_sync(
        QueuedTask(
            job_id="job-u1",
            item_id="item-u1",
            user_id=reg_user.user.id,
            accent_hex="#D96B43",
            work_dir=work_dir,
            quality_preset="fast",
        )
    )

    # Heavy intermediate directories cleaned up after publishing
    assert not (work_dir / "raw").exists()
    assert not (work_dir / "extracted").exists()

    # Queue recovery test for interrupted jobs
    work_dir_2 = storage_dir / "jobs" / "job-u2"
    (work_dir_2 / "raw").mkdir(parents=True)
    _make_object_photo(work_dir_2 / "raw" / "one.png")
    db.create_job(job_id="job-u2", item_id="item-u1", work_dir=str(work_dir_2), queue_position=1, user_id=reg_user.user.id)
    assert worker.recover_unfinished_jobs() == 1

    owner_items = list_items(fake_req, user=user_row)  # type: ignore[arg-type]
    other_items = list_items(fake_req, user=other_row)  # type: ignore[arg-type]
    assert len(owner_items) == 1
    assert owner_items[0].status == "ready_3d"
    assert len(owner_items[0].views) == 9
    assert len(other_items) == 0

    patched = patch_item("item-u1", ItemPatchRequest(title="Новая ваза"), fake_req, user=user_row)  # type: ignore[arg-type]
    assert patched.title == "Новая ваза"

    # 4. Support ticket isolation + specialist reply
    ticket = create_support_ticket(
        SupportTicketCreateRequest(
            subject="Вопрос по VR",
            category="viewer_vr",
            message="Как открыть модель в VR?",
            item_id="item-u1",
            item_title="Новая ваза",
        ),
        fake_req,  # type: ignore[arg-type]
        user=user_row,
    )
    assert len(list_support_tickets(fake_req, user=other_row)) == 0  # type: ignore[arg-type]
    assert len(list_support_tickets(fake_req, user=sup_row)) == 1  # type: ignore[arg-type]

    resolved = update_support_ticket(
        ticket.id,
        SupportTicketPatchRequest(status="resolved", response="Нажмите кнопку VR в просмотрщике."),
        fake_req,  # type: ignore[arg-type]
        user=sup_row,
    )
    assert resolved.status == "resolved"

    # 5. 152-FZ full account & media deletion
    del_res = delete_me(fake_req, user=user_row)  # type: ignore[arg-type]
    assert del_res["deleted"] is True
    assert db.get_user_by_id(reg_user.user.id) is None
    assert not (storage_dir / "models" / "item-u1.glb").exists()
    assert not (storage_dir / "items" / "item-u1").exists()
