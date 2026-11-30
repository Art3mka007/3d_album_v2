from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np


STANDARD_9_ANGLES: list[tuple[float, float]] = [
    (0.0, 10.0),
    (45.0, 10.0),
    (90.0, 10.0),
    (135.0, 10.0),
    (180.0, 10.0),
    (225.0, 10.0),
    (270.0, 10.0),
    (315.0, 10.0),
    (0.0, 90.0),
]


@dataclass
class VisualHullMesh:
    positions: np.ndarray  # (V, 3) float32
    normals: np.ndarray  # (V, 3) float32
    colors: np.ndarray  # (V, 3) float32 in [0, 1]
    indices: np.ndarray  # (F, 3) uint32


def reconstruct_visual_hull_mesh(
    rgba_paths: list[Path],
    *,
    grid_res: int = 44,
) -> VisualHullMesh:
    """
    Reconstructs a volumetric 3D mesh via multi-view Shape-from-Silhouette (Visual Hull)
    carving across the segmented RGBA camera views, followed by Taubin surface smoothing
    and multi-view projective RGB vertex color baking.
    """
    if not rgba_paths:
        raise ValueError("No segmented views provided for Visual Hull reconstruction")

    views_rgba: list[np.ndarray] = []
    masks_dilated: list[np.ndarray] = []
    angles: list[tuple[float, float]] = []

    n = len(rgba_paths)
    sample_size = 112
    dilate_kernel = np.ones((3, 3), np.uint8)

    for idx, p in enumerate(rgba_paths):
        img = cv2.imread(str(p), cv2.IMREAD_UNCHANGED)
        if img is None:
            continue
        if img.ndim == 2:
            img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGRA)
        elif img.shape[2] == 3:
            alpha = np.full(img.shape[:2], 255, dtype=np.uint8)
            img = np.dstack([img, alpha])

        resized = cv2.resize(img, (sample_size, sample_size), interpolation=cv2.INTER_AREA)
        rgba = cv2.cvtColor(resized, cv2.COLOR_BGRA2RGBA)
        mask = (rgba[:, :, 3] > 72).astype(np.uint8)
        dilated = cv2.dilate(mask, dilate_kernel, iterations=1) > 0

        views_rgba.append(rgba)
        masks_dilated.append(dilated)
        if n == 9:
            angles.append(STANDARD_9_ANGLES[idx])
        else:
            yaw = (360.0 * idx) / max(1, n)
            angles.append((yaw, 12.0))

    if not views_rgba:
        raise ValueError("Failed to decode segmented views")

    # 1. Build 3D voxel centers in [-0.9, 0.9]^3
    coords = np.linspace(-0.88, 0.88, grid_res, dtype=np.float32)
    gx, gy, gz = np.meshgrid(coords, coords, coords, indexing="ij")
    vx = gx.ravel()
    vy = gy.ravel()
    vz = gz.ravel()

    votes = np.zeros(vx.shape[0], dtype=np.int32)
    valid_views = len(views_rgba)
    proj_scale = 0.44  # matches 80% centered padding in background_cutout

    for view_idx in range(valid_views):
        yaw_deg, tilt_deg = angles[view_idx]
        yaw = math.radians(yaw_deg)
        tilt = math.radians(tilt_deg)
        cos_y, sin_y = math.cos(yaw), math.sin(yaw)
        cos_t, sin_t = math.cos(tilt), math.sin(tilt)

        rx = vx * cos_y - vz * sin_y
        rz0 = vx * sin_y + vz * cos_y
        cy = vy * cos_t - rz0 * sin_t

        u = np.round((0.5 + rx * proj_scale) * (sample_size - 1)).astype(np.int32)
        v = np.round((0.5 - cy * proj_scale) * (sample_size - 1)).astype(np.int32)

        in_bounds = (u >= 0) & (u < sample_size) & (v >= 0) & (v < sample_size)
        u_clip = np.clip(u, 0, sample_size - 1)
        v_clip = np.clip(v, 0, sample_size - 1)
        hit = in_bounds & masks_dilated[view_idx][v_clip, u_clip]
        votes += hit.astype(np.int32)

    # Soft-consensus threshold handles slight hand-held framing jitter
    required_votes = valid_views if valid_views <= 4 else max(4, int(math.ceil(valid_views * 0.85)))
    occ = votes.reshape((grid_res, grid_res, grid_res)) >= required_votes

    while not np.any(occ) and required_votes > 1:
        required_votes -= 1
        occ = votes.reshape((grid_res, grid_res, grid_res)) >= required_votes

    if not np.any(occ):
        # Safety fallback ellipsoid if silhouettes failed completely
        occ = (gx * gx + gy * gy + gz * gz) <= 0.25

    occ = _largest_3d_component(occ)

    # 2. Extract boundary surface quads and shared vertices
    positions, faces = _extract_voxel_surface(occ, grid_res)

    # 3. Taubin smoothing (shrink-resistant organic surface)
    positions = _taubin_smooth(positions, faces, iterations=4, lam=0.45, mu=-0.46)

    # 4. Normalize mesh to rest cleanly on studio pedestal (min_y = 0.02, max_dim = 1.45)
    bmin = positions.min(axis=0)
    bmax = positions.max(axis=0)
    extent = np.maximum(bmax - bmin, 1e-4)
    scale = 1.45 / float(extent.max())
    center_xz = (bmin + bmax) * 0.5
    positions[:, 0] = (positions[:, 0] - center_xz[0]) * scale
    positions[:, 2] = (positions[:, 2] - center_xz[2]) * scale
    positions[:, 1] = (positions[:, 1] - bmin[1]) * scale + 0.02

    # 5. Compute smooth per-vertex normals
    normals = _compute_vertex_normals(positions, faces)

    # 6. Multi-view projective RGB vertex color baking
    colors = _bake_multiview_vertex_colors(
        positions=positions,
        normals=normals,
        views_rgba=views_rgba,
        angles=angles,
        proj_scale=proj_scale,
    )

    return VisualHullMesh(
        positions=positions.astype(np.float32),
        normals=normals.astype(np.float32),
        colors=colors.astype(np.float32),
        indices=faces.astype(np.uint32),
    )


def write_visual_hull_obj(mesh: VisualHullMesh, obj_path: Path) -> Path:
    obj_path.parent.mkdir(parents=True, exist_ok=True)
    lines = ["# 3D-Album Visual Hull Reconstructed Mesh\n", "o ReconstructedObject\n"]
    for pos, col in zip(mesh.positions, mesh.colors):
        lines.append(f"v {pos[0]:.5f} {pos[1]:.5f} {pos[2]:.5f} {col[0]:.4f} {col[1]:.4f} {col[2]:.4f}\n")
    for n in mesh.normals:
        lines.append(f"vn {n[0]:.5f} {n[1]:.5f} {n[2]:.5f}\n")
    for tri in mesh.indices:
        a, b, c = int(tri[0]) + 1, int(tri[1]) + 1, int(tri[2]) + 1
        lines.append(f"f {a}//{a} {b}//{b} {c}//{c}\n")
    obj_path.write_text("".join(lines), encoding="utf-8")
    return obj_path


def _largest_3d_component(occ: np.ndarray) -> np.ndarray:
    """Keeps the largest 6-connected component in a 3D boolean grid."""
    visited = np.zeros_like(occ, dtype=bool)
    shape = occ.shape
    best_comp: list[tuple[int, int, int]] = []

    coords = np.argwhere(occ)
    for start in coords:
        sx, sy, sz = int(start[0]), int(start[1]), int(start[2])
        if visited[sx, sy, sz]:
            continue
        stack = [(sx, sy, sz)]
        visited[sx, sy, sz] = True
        comp: list[tuple[int, int, int]] = []
        while stack:
            x, y, z = stack.pop()
            comp.append((x, y, z))
            for dx, dy, dz in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1)):
                nx, ny, nz = x + dx, y + dy, z + dz
                if 0 <= nx < shape[0] and 0 <= ny < shape[1] and 0 <= nz < shape[2]:
                    if occ[nx, ny, nz] and not visited[nx, ny, nz]:
                        visited[nx, ny, nz] = True
                        stack.append((nx, ny, nz))
        if len(comp) > len(best_comp):
            best_comp = comp

    out = np.zeros_like(occ, dtype=bool)
    for x, y, z in best_comp:
        out[x, y, z] = True
    return out


def _extract_voxel_surface(occ: np.ndarray, grid_res: int) -> tuple[np.ndarray, np.ndarray]:
    """Extracts shared-vertex boundary triangles from an occupied voxel grid."""
    padded = np.pad(occ, 1, mode="constant", constant_values=False)
    vert_map: dict[tuple[int, int, int], int] = {}
    verts: list[tuple[float, float, float]] = []
    tris: list[tuple[int, int, int]] = []

    step = 1.76 / float(grid_res)
    origin = -0.88

    def get_vid(ix: int, iy: int, iz: int) -> int:
        key = (ix, iy, iz)
        vid = vert_map.get(key)
        if vid is None:
            vid = len(verts)
            vert_map[key] = vid
            verts.append((origin + (ix - 1) * step, origin + (iy - 1) * step, origin + (iz - 1) * step))
        return vid

    # 6 neighbor directions with outward winding order
    directions = [
        ((1, 0, 0), [(1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)]),
        ((-1, 0, 0), [(0, 0, 1), (0, 1, 1), (0, 1, 0), (0, 0, 0)]),
        ((0, 1, 0), [(0, 1, 0), (0, 1, 1), (1, 1, 1), (1, 1, 0)]),
        ((0, -1, 0), [(0, 0, 1), (0, 0, 0), (1, 0, 0), (1, 0, 1)]),
        ((0, 0, 1), [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)]),
        ((0, 0, -1), [(1, 0, 0), (0, 0, 0), (0, 1, 0), (1, 1, 0)]),
    ]

    occ_indices = np.argwhere(occ)
    for ix0, iy0, iz0 in occ_indices:
        px, py, pz = int(ix0) + 1, int(iy0) + 1, int(iz0) + 1
        for (dx, dy, dz), corners in directions:
            if not padded[px + dx, py + dy, pz + dz]:
                v0 = get_vid(px + corners[0][0], py + corners[0][1], pz + corners[0][2])
                v1 = get_vid(px + corners[1][0], py + corners[1][1], pz + corners[1][2])
                v2 = get_vid(px + corners[2][0], py + corners[2][1], pz + corners[2][2])
                v3 = get_vid(px + corners[3][0], py + corners[3][1], pz + corners[3][2])
                tris.append((v0, v1, v2))
                tris.append((v0, v2, v3))

    return np.array(verts, dtype=np.float32), np.array(tris, dtype=np.uint32)


def _taubin_smooth(
    positions: np.ndarray,
    faces: np.ndarray,
    *,
    iterations: int = 4,
    lam: float = 0.45,
    mu: float = -0.46,
) -> np.ndarray:
    n_verts = positions.shape[0]
    if n_verts == 0 or faces.shape[0] == 0:
        return positions

    neighbors: list[set[int]] = [set() for _ in range(n_verts)]
    for a, b, c in faces:
        ia, ib, ic = int(a), int(b), int(c)
        neighbors[ia].update((ib, ic))
        neighbors[ib].update((ia, ic))
        neighbors[ic].update((ia, ib))

    pos = positions.copy()
    for _ in range(iterations):
        for factor in (lam, mu):
            next_pos = pos.copy()
            for v_idx in range(n_verts):
                nbrs = neighbors[v_idx]
                if not nbrs:
                    continue
                avg = pos[list(nbrs)].mean(axis=0)
                next_pos[v_idx] = pos[v_idx] + factor * (avg - pos[v_idx])
            pos = next_pos
    return pos


def _compute_vertex_normals(positions: np.ndarray, faces: np.ndarray) -> np.ndarray:
    normals = np.zeros_like(positions, dtype=np.float32)
    if faces.shape[0] == 0:
        normals[:, 1] = 1.0
        return normals

    v0 = positions[faces[:, 0]]
    v1 = positions[faces[:, 1]]
    v2 = positions[faces[:, 2]]
    face_normals = np.cross(v1 - v0, v2 - v0)

    np.add.at(normals, faces[:, 0], face_normals)
    np.add.at(normals, faces[:, 1], face_normals)
    np.add.at(normals, faces[:, 2], face_normals)

    lengths = np.linalg.norm(normals, axis=1, keepdims=True)
    lengths = np.where(lengths < 1e-8, 1.0, lengths)
    return (normals / lengths).astype(np.float32)


def _bake_multiview_vertex_colors(
    *,
    positions: np.ndarray,
    normals: np.ndarray,
    views_rgba: list[np.ndarray],
    angles: list[tuple[float, float]],
    proj_scale: float,
) -> np.ndarray:
    n_verts = positions.shape[0]
    if n_verts == 0:
        return np.zeros((0, 3), dtype=np.float32)

    sample_h, sample_w = views_rgba[0].shape[:2]

    # Map normalized mesh coordinates back to [-0.85, 0.85] centered around origin for projection
    bmin = positions.min(axis=0)
    bmax = positions.max(axis=0)
    center = (bmin + bmax) * 0.5
    half_extent = max(float((bmax - bmin).max()) * 0.5, 1e-4)
    norm_pos = (positions - center) / half_extent * 0.82

    vx = norm_pos[:, 0]
    vy = norm_pos[:, 1]
    vz = norm_pos[:, 2]

    color_acc = np.zeros((n_verts, 3), dtype=np.float32)
    weight_acc = np.zeros(n_verts, dtype=np.float32)

    for view_idx, rgba in enumerate(views_rgba):
        yaw_deg, tilt_deg = angles[view_idx]
        yaw = math.radians(yaw_deg)
        tilt = math.radians(tilt_deg)
        cos_y, sin_y = math.cos(yaw), math.sin(yaw)
        cos_t, sin_t = math.cos(tilt), math.sin(tilt)

        cam_dir = np.array(
            [sin_y * cos_t, sin_t, cos_y * cos_t],
            dtype=np.float32,
        )
        alignment = np.maximum(0.0, normals @ cam_dir) ** 2

        rx = vx * cos_y - vz * sin_y
        rz0 = vx * sin_y + vz * cos_y
        cy = vy * cos_t - rz0 * sin_t

        u = np.clip(np.round((0.5 + rx * proj_scale) * (sample_w - 1)).astype(np.int32), 0, sample_w - 1)
        v = np.clip(np.round((0.5 - cy * proj_scale) * (sample_h - 1)).astype(np.int32), 0, sample_h - 1)

        sampled = rgba[v, u]
        fg_mask = sampled[:, 3] > 80
        w = np.where(fg_mask, alignment, 0.0)

        rgb = sampled[:, :3].astype(np.float32) / 255.0
        color_acc += rgb * w[:, None]
        weight_acc += w

    # Fill any unmapped bottom/crevice vertices with average object color
    valid = weight_acc > 1e-4
    if np.any(valid):
        avg_color = (color_acc[valid] / weight_acc[valid, None]).mean(axis=0)
    else:
        avg_color = np.array([0.85, 0.42, 0.26], dtype=np.float32)

    out = np.empty((n_verts, 3), dtype=np.float32)
    out[valid] = color_acc[valid] / weight_acc[valid, None]
    out[~valid] = avg_color
    return np.clip(out, 0.0, 1.0)
