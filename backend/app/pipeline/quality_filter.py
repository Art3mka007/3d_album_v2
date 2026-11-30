from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import cv2

from .background_cutout import process_file_background_cutout


@dataclass
class QualityFilterResult:
    ok: bool
    prepared_frames: list[Path] = field(default_factory=list)
    cutout_frames: list[Path] = field(default_factory=list)
    passport_path: Path | None = None
    average_sharpness: float = 0.0
    issues: list[dict[str, Any]] = field(default_factory=list)


def compute_laplacian_variance(image: Any) -> float:
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def filter_and_normalize_a2(
    *,
    frame_paths: list[Path],
    prepared_dir: Path,
    cutout_dir: Path | None = None,
    min_sharpness_variance: float = 24.0,
    min_required_frames: int = 6,
    max_dim: int = 1024,
) -> QualityFilterResult:
    """
    IDEF0 A2: Score sharpness via OpenCV Laplacian variance, reject blurry frames,
    normalize image resolution, perform server-side background segmentation (GrabCut / rembg),
    and write `dataset_passport.json`.
    """
    prepared_dir.mkdir(parents=True, exist_ok=True)
    resolved_cutout_dir = cutout_dir or (prepared_dir.parent / "cutouts")
    resolved_cutout_dir.mkdir(parents=True, exist_ok=True)

    accepted: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    scores: list[float] = []
    cutout_paths: list[Path] = []

    for src_path in frame_paths:
        img = cv2.imread(str(src_path), cv2.IMREAD_UNCHANGED)
        if img is None:
            continue

        bgr = img[:, :, :3] if (img.ndim == 3 and img.shape[2] == 4) else img
        sharpness = round(compute_laplacian_variance(bgr), 2)
        scores.append(sharpness)

        if sharpness < min_sharpness_variance:
            rejected.append({"source": src_path.name, "sharpness": sharpness})
            continue

        h, w = img.shape[:2]
        scale = min(1.0, float(max_dim) / max(w, h))
        if scale < 1.0:
            new_w = max(64, int(round(w * scale)))
            new_h = max(64, int(round(h * scale)))
            img = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)

        idx = len(accepted)
        out_name = f"view_{idx:04d}.png"
        out_path = prepared_dir / out_name
        cv2.imwrite(str(out_path), img)

        cutout_path = resolved_cutout_dir / out_name
        process_file_background_cutout(out_path, cutout_path, output_size=768)
        cutout_paths.append(cutout_path)

        accepted.append(
            {
                "index": idx,
                "file": out_name,
                "cutout_file": str(cutout_path),
                "source": src_path.name,
                "width": int(img.shape[1]),
                "height": int(img.shape[0]),
                "sharpness": sharpness,
            }
        )

    avg_sharpness = round(sum(scores) / len(scores), 2) if scores else 0.0
    passport_path = prepared_dir / "dataset_passport.json"
    passport_data = {
        "total_input_frames": len(frame_paths),
        "accepted_frames": len(accepted),
        "rejected_blurry_frames": len(rejected),
        "average_sharpness": avg_sharpness,
        "min_sharpness_threshold": min_sharpness_variance,
        "frames": accepted,
        "rejected": rejected,
    }
    passport_path.write_text(json.dumps(passport_data, ensure_ascii=False, indent=2), encoding="utf-8")

    prepared_paths = [prepared_dir / item["file"] for item in accepted]

    if len(prepared_paths) < min_required_frames:
        issues = [
            {
                "code": "blurry_frames",
                "severity": "error",
                "message": (
                    f"После фильтрации резкости осталось только {len(prepared_paths)} из "
                    f"{len(frame_paths)} кадров (порог {min_sharpness_variance}, ср. резкость {avg_sharpness})."
                ),
                "recommendation": "Повторите съёмку при более ярком освещении и фиксируйте камеру в момент каждого кадра.",
            }
        ]
        return QualityFilterResult(
            ok=False,
            prepared_frames=prepared_paths,
            cutout_frames=cutout_paths,
            passport_path=passport_path,
            average_sharpness=avg_sharpness,
            issues=issues,
        )

    return QualityFilterResult(
        ok=True,
        prepared_frames=prepared_paths,
        cutout_frames=cutout_paths,
        passport_path=passport_path,
        average_sharpness=avg_sharpness,
        issues=[],
    )
