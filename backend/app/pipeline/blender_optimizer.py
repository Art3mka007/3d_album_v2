from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from .glb_builder import build_mesh_glb
from .visual_hull import VisualHullMesh


@dataclass
class OptimizationResult:
    ok: bool
    glb_path: Path | None
    mode_used: str
    log: str = ""


def optimize_and_export_a4(
    *,
    obj_path: Path,
    output_glb: Path,
    visual_hull_mesh: VisualHullMesh | None = None,
    blender_bin: str = "blender",
    max_target_faces: int = 25000,
    max_glb_size_mb: float = 15.0,
) -> OptimizationResult:
    """
    IDEF0 A4: Optimizes reconstructed mesh and exports `.glb` via Blender headless
    when installed, otherwise serializes the smoothed volumetric Visual Hull mesh
    into standard glTF 2.0 `.glb`.
    """
    output_glb.parent.mkdir(parents=True, exist_ok=True)
    blender_exe = shutil.which(blender_bin)
    script_path = Path(__file__).parent / "scripts" / "blender_optimize.py"

    if blender_exe and script_path.exists() and obj_path.exists():
        cmd = [
            blender_exe,
            "--background",
            "--python",
            str(script_path),
            "--",
            "--input",
            str(obj_path),
            "--output",
            str(output_glb),
            "--max-faces",
            str(max_target_faces),
            "--max-size-mb",
            str(max_glb_size_mb),
        ]
        try:
            proc = subprocess.run(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=300,
            )
            if proc.returncode == 0 and output_glb.exists() and output_glb.stat().st_size > 0:
                return OptimizationResult(
                    ok=True,
                    glb_path=output_glb,
                    mode_used="blender_headless",
                    log=proc.stdout[-1500:],
                )
        except Exception:
            pass

    if visual_hull_mesh is None:
        return OptimizationResult(
            ok=False,
            glb_path=None,
            mode_used="none",
            log="Blender not found and no Visual Hull mesh available.",
        )

    build_mesh_glb(mesh=visual_hull_mesh, output_glb=output_glb)
    return OptimizationResult(
        ok=True,
        glb_path=output_glb,
        mode_used="visual_hull_glb",
        log="Exported volumetric 3D glTF 2.0 (.glb) model.",
    )
