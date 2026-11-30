from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from .visual_hull import VisualHullMesh, reconstruct_visual_hull_mesh, write_visual_hull_obj


@dataclass
class PhotogrammetryResult:
    ok: bool
    obj_path: Path | None
    mode_used: str
    visual_hull_mesh: VisualHullMesh | None = None
    log: str = ""


def is_docker_available() -> bool:
    return shutil.which("docker") is not None


def run_meshroom_a3(
    *,
    prepared_dir: Path,
    cutout_frames: list[Path],
    meshroom_out_dir: Path,
    pipeline_mode: str = "auto",
    docker_image: str = "alicevision/meshroom:2023.3.0-av3.2.0-centos7-cuda11.3.1",
    use_gpu: bool = True,
    timeout_sec: int = 1800,
    visual_hull_resolution: int = 48,
) -> PhotogrammetryResult:
    """
    IDEF0 A3: Runs AliceVision Meshroom inside a single-GPU Docker container when
    `PIPELINE_MODE=meshroom_docker` (or `auto` when Docker & image are ready),
    otherwise performs real multi-view 3D Visual Hull (Shape-from-Silhouette) reconstruction
    from the segmented RGBA object views.
    """
    meshroom_out_dir.mkdir(parents=True, exist_ok=True)
    input_images = sorted(prepared_dir.glob("view_*.png"))
    if not input_images:
        return PhotogrammetryResult(ok=False, obj_path=None, mode_used="none", log="No prepared images")

    should_try_docker = pipeline_mode == "meshroom_docker" or (
        pipeline_mode == "auto" and is_docker_available() and _docker_image_exists(docker_image)
    )

    if should_try_docker and is_docker_available():
        cmd = ["docker", "run", "--rm"]
        if use_gpu:
            cmd.extend(["--gpus", "all"])
        cmd.extend(
            [
                "-v",
                f"{prepared_dir.resolve()}:/input:ro",
                "-v",
                f"{meshroom_out_dir.resolve()}:/output",
                docker_image,
                "meshroom_batch",
                "--input",
                "/input",
                "--output",
                "/output",
            ]
        )
        try:
            proc = subprocess.run(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=timeout_sec,
            )
            obj_candidates = list(meshroom_out_dir.rglob("texturedMesh.obj")) or list(
                meshroom_out_dir.rglob("*.obj")
            )
            if proc.returncode == 0 and obj_candidates:
                return PhotogrammetryResult(
                    ok=True,
                    obj_path=obj_candidates[0],
                    mode_used="meshroom_docker",
                    log=proc.stdout[-2000:],
                )
            if pipeline_mode == "meshroom_docker":
                return PhotogrammetryResult(
                    ok=False,
                    obj_path=None,
                    mode_used="meshroom_docker",
                    log=proc.stdout[-2000:],
                )
        except Exception as exc:
            if pipeline_mode == "meshroom_docker":
                return PhotogrammetryResult(
                    ok=False,
                    obj_path=None,
                    mode_used="meshroom_docker",
                    log=str(exc),
                )

    # Multi-view 3D Visual Hull reconstruction from segmented RGBA silhouettes
    hull_sources = cutout_frames if cutout_frames else input_images
    mesh = reconstruct_visual_hull_mesh(hull_sources, grid_res=visual_hull_resolution)
    hull_obj = meshroom_out_dir / "visual_hull.obj"
    write_visual_hull_obj(mesh, hull_obj)
    return PhotogrammetryResult(
        ok=True,
        obj_path=hull_obj,
        mode_used="visual_hull_3d",
        visual_hull_mesh=mesh,
        log=f"Built volumetric 3D Visual Hull ({len(mesh.positions)} vertices, {len(mesh.indices)} faces).",
    )


def _docker_image_exists(image: str) -> bool:
    try:
        proc = subprocess.run(
            ["docker", "image", "inspect", image],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=5,
        )
        return proc.returncode == 0
    except Exception:
        return False
