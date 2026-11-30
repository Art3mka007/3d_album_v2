from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import cv2
import numpy as np


@dataclass
class ExtractionResult:
    ok: bool
    frame_paths: list[Path] = field(default_factory=list)
    duration_sec: float | None = None
    issues: list[dict[str, Any]] = field(default_factory=list)


def _check_object_presence(image_path: Path) -> bool:
    """
    Heuristic A12 check: verifies the central region differs from the outer frame
    and contains enough structural detail (avoids empty/blank frames).
    """
    img = cv2.imread(str(image_path))
    if img is None:
        return False
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape[:2]
    if h < 32 or w < 32:
        return False

    center = gray[h // 4 : (3 * h) // 4, w // 4 : (3 * w) // 4]
    center_std = float(np.std(center))
    edges = cv2.Canny(center, 40, 120)
    edge_ratio = float(np.count_nonzero(edges)) / max(1, center.size)
    return center_std >= 8.0 or edge_ratio >= 0.004


def extract_frames_a1(
    *,
    raw_dir: Path,
    extracted_dir: Path,
    min_frames_for_3d: int = 6,
    min_video_duration_sec: float = 2.0,
    target_fps: float = 2.5,
) -> ExtractionResult:
    """
    IDEF0 A1: Decode input MP4/MOV/WebM video (via FFmpeg or OpenCV fallback)
    or ingest uploaded multi-angle image series, then perform primary object-presence
    and frame-count checks.
    """
    extracted_dir.mkdir(parents=True, exist_ok=True)
    issues: list[dict[str, Any]] = []

    video_exts = {".mp4", ".mov", ".webm", ".mkv", ".avi"}
    image_exts = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}

    videos = sorted(p for p in raw_dir.iterdir() if p.is_file() and p.suffix.lower() in video_exts)
    images = sorted(p for p in raw_dir.iterdir() if p.is_file() and p.suffix.lower() in image_exts)

    duration_sec: float | None = None
    candidate_frames: list[Path] = []

    if videos:
        video_path = videos[0]
        duration_sec = _probe_video_duration(video_path)
        if duration_sec is not None and duration_sec < min_video_duration_sec:
            issues.append(
                {
                    "code": "video_too_short",
                    "severity": "error",
                    "message": f"Длительность видео слишком мала ({duration_sec:.1f} с).",
                    "recommendation": "Снимите плавный круговой обход объекта длительностью от 4 до 20 секунд.",
                }
            )
            return ExtractionResult(ok=False, duration_sec=duration_sec, issues=issues)

        candidate_frames = _extract_video_frames(video_path, extracted_dir, target_fps=target_fps)
    elif images:
        for idx, src in enumerate(images):
            dst = extracted_dir / f"frame_{idx:04d}{src.suffix.lower()}"
            shutil.copy2(src, dst)
            candidate_frames.append(dst)
    else:
        issues.append(
            {
                "code": "insufficient_frames",
                "severity": "error",
                "message": "Не найдено исходное видео или серия фотографий.",
                "recommendation": "Загрузите видео MP4/MOV или минимум 6 фотографий объекта.",
            }
        )
        return ExtractionResult(ok=False, issues=issues)

    # A12: Filter frames without visible object/detail
    valid_frames = [p for p in candidate_frames if _check_object_presence(p)]

    if len(candidate_frames) > 0 and len(valid_frames) == 0:
        issues.append(
            {
                "code": "object_not_detected",
                "severity": "error",
                "message": "На кадрах не удалось обнаружить чёткий силуэт объекта.",
                "recommendation": "Расположите предмет в центре кадра на контрастном фоне при хорошем освещении.",
            }
        )
        return ExtractionResult(ok=False, frame_paths=[], duration_sec=duration_sec, issues=issues)

    if len(valid_frames) < min_frames_for_3d:
        issues.append(
            {
                "code": "insufficient_frames",
                "severity": "error",
                "message": f"Недостаточно пригодных кадров ({len(valid_frames)} из требуемых {min_frames_for_3d}).",
                "recommendation": "Сделайте полный круговой обход предмета и добавьте верхний ракурс.",
            }
        )
        return ExtractionResult(ok=False, frame_paths=valid_frames, duration_sec=duration_sec, issues=issues)

    return ExtractionResult(
        ok=True,
        frame_paths=valid_frames,
        duration_sec=duration_sec,
        issues=[],
    )


def _probe_video_duration(video_path: Path) -> float | None:
    cap = cv2.VideoCapture(str(video_path))
    try:
        if not cap.isOpened():
            return None
        fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
        frames = cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0
        if fps > 0 and frames > 0:
            return float(frames / fps)
        return None
    finally:
        cap.release()


def _extract_video_frames(video_path: Path, out_dir: Path, target_fps: float = 2.5) -> list[Path]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        pattern = str(out_dir / "frame_%04d.jpg")
        cmd = [
            ffmpeg_bin,
            "-y",
            "-i",
            str(video_path),
            "-vf",
            f"fps={target_fps}",
            "-q:v",
            "2",
            pattern,
        ]
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180)
        if proc.returncode == 0:
            extracted = sorted(out_dir.glob("frame_*.jpg"))
            if extracted:
                return extracted

    # OpenCV fallback if ffmpeg binary is not installed on host
    cap = cv2.VideoCapture(str(video_path))
    extracted_paths: list[Path] = []
    try:
        if not cap.isOpened():
            return []
        fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
        step = max(1, int(round(fps / max(0.5, target_fps))))
        frame_idx = 0
        saved_idx = 0
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            if frame_idx % step == 0:
                out_path = out_dir / f"frame_{saved_idx:04d}.jpg"
                cv2.imwrite(str(out_path), frame, [cv2.IMWRITE_JPEG_QUALITY, 94])
                extracted_paths.append(out_path)
                saved_idx += 1
            frame_idx += 1
    finally:
        cap.release()
    return extracted_paths
