from __future__ import annotations

import io
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image


def is_rembg_available() -> bool:
    try:
        import rembg  # type: ignore  # noqa: F401

        return True
    except Exception:
        return False


def segment_foreground_rgba(
    image_bgr: np.ndarray,
    *,
    output_size: int = 768,
    existing_alpha: np.ndarray | None = None,
) -> np.ndarray:
    """
    Server-side foreground object segmentation (returns centered RGBA PNG array).
    Uses neural `rembg` when installed, otherwise multi-cue OpenCV GrabCut
    (CIE Lab border statistics + edge/center saliency + hole fill + halo cleanup).
    """
    if is_rembg_available():
        try:
            import rembg  # type: ignore

            rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
            pil_in = Image.fromarray(rgb)
            buf_in = io.BytesIO()
            pil_in.save(buf_in, format="PNG")
            out_bytes = rembg.remove(buf_in.getvalue())
            pil_out = Image.open(io.BytesIO(out_bytes)).convert("RGBA")
            rgba = np.array(pil_out)
            bgra = cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGRA)
            return _center_and_pad_bgra(bgra, output_size=output_size)
        except Exception:
            pass

    # If the incoming image already carries a strong clean alpha channel, refine and center it
    if existing_alpha is not None:
        transparent_ratio = float(np.mean(existing_alpha < 30))
        opaque_ratio = float(np.mean(existing_alpha > 200))
        if transparent_ratio > 0.12 and opaque_ratio > 0.04:
            bgra = np.dstack([image_bgr, existing_alpha])
            return _center_and_pad_bgra(bgra, output_size=output_size)

    alpha = _grabcut_multicue_alpha(image_bgr)
    decontaminated_bgr = _decontaminate_edges(image_bgr, alpha)
    bgra = np.dstack([decontaminated_bgr, alpha])
    return _center_and_pad_bgra(bgra, output_size=output_size)


def process_file_background_cutout(
    input_path: Path,
    output_path: Path,
    *,
    output_size: int = 768,
) -> Path:
    raw = cv2.imread(str(input_path), cv2.IMREAD_UNCHANGED)
    if raw is None:
        raise ValueError(f"Cannot read image: {input_path}")

    existing_alpha = None
    if raw.ndim == 3 and raw.shape[2] == 4:
        bgr = raw[:, :, :3]
        existing_alpha = raw[:, :, 3]
    elif raw.ndim == 2:
        bgr = cv2.cvtColor(raw, cv2.COLOR_GRAY2BGR)
    else:
        bgr = raw

    bgra = segment_foreground_rgba(bgr, output_size=output_size, existing_alpha=existing_alpha)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(output_path), bgra)
    return output_path


def _grabcut_multicue_alpha(bgr: np.ndarray) -> np.ndarray:
    h, w = bgr.shape[:2]
    max_work = 420
    scale = min(1.0, float(max_work) / max(h, w))
    work_w = max(48, int(round(w * scale)))
    work_h = max(48, int(round(h * scale)))
    small = cv2.resize(bgr, (work_w, work_h), interpolation=cv2.INTER_AREA)

    lab = cv2.cvtColor(small, cv2.COLOR_BGR2LAB).astype(np.float32)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)

    # 1. Sample outer border ring for background Lab color model
    border = max(4, int(round(min(work_w, work_h) * 0.06)))
    border_mask = np.zeros((work_h, work_w), dtype=bool)
    border_mask[:border, :] = True
    border_mask[-border:, :] = True
    border_mask[:, :border] = True
    border_mask[:, -border:] = True

    border_pixels = lab[border_mask]
    bg_median = np.median(border_pixels, axis=0)
    border_dist = np.linalg.norm(border_pixels - bg_median, axis=1)
    bg_mad = float(np.median(border_dist))
    bg_thresh = max(12.0, min(28.0, 11.0 + bg_mad * 1.6))

    lab_dist = np.linalg.norm(lab - bg_median, axis=2)

    # 2. Structural edges & center radial prior
    edges = cv2.Canny(gray, 35, 110)
    edges_dilated = cv2.dilate(edges, np.ones((7, 7), np.uint8), iterations=1) > 0

    yy, xx = np.mgrid[0:work_h, 0:work_w]
    nx = (xx - work_w * 0.5) / max(1.0, work_w * 0.5)
    ny = (yy - work_h * 0.5) / max(1.0, work_h * 0.5)
    radial = np.hypot(nx, ny)

    # 3. Build GrabCut trimap
    gc_mask = np.full((work_h, work_w), cv2.GC_PR_BGD, dtype=np.uint8)

    # Pixels far in Lab color from border or strong central edges -> probable foreground
    probable_fg = ((lab_dist > bg_thresh) | edges_dilated) & (radial < 0.92)
    gc_mask[probable_fg] = cv2.GC_PR_FGD

    # Definite foreground core: high Lab contrast OR dense central edge region
    definite_fg = (lab_dist > bg_thresh * 1.85) & (radial < 0.65)
    gc_mask[definite_fg] = cv2.GC_FGD

    # Definite background: outer frame matching border color
    definite_bg = border_mask & (lab_dist < bg_thresh * 1.35)
    gc_mask[definite_bg] = cv2.GC_BGD

    # Safety: GrabCut requires both BG and FG seeds
    if not np.any((gc_mask == cv2.GC_BGD) | (gc_mask == cv2.GC_PR_BGD)):
        gc_mask[0:3, 0:3] = cv2.GC_BGD
    if not np.any((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD)):
        cy0, cy1 = work_h // 3, (2 * work_h) // 3
        cx0, cx1 = work_w // 3, (2 * work_w) // 3
        gc_mask[cy0:cy1, cx0:cx1] = cv2.GC_PR_FGD

    bg_model = np.zeros((1, 65), np.float64)
    fg_model = np.zeros((1, 65), np.float64)
    try:
        cv2.grabCut(small, gc_mask, None, bg_model, fg_model, 5, cv2.GC_INIT_WITH_MASK)
        fg_bin = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 255, 0).astype(
            np.uint8
        )
    except Exception:
        fg_bin = np.where(probable_fg, 255, 0).astype(np.uint8)

    # Fallback if GrabCut collapsed to empty or full frame
    fg_ratio = float(np.mean(fg_bin > 0))
    if fg_ratio < 0.02 or fg_ratio > 0.92:
        fg_bin = np.where(lab_dist > bg_thresh * 1.15, 255, 0).astype(np.uint8)

    # 4. Keep dominant central component & fill enclosed interior holes
    fg_clean = _keep_central_component_and_fill(fg_bin)

    # 5. Upscale & feather edges smoothly
    alpha_full = cv2.resize(fg_clean, (w, h), interpolation=cv2.INTER_LINEAR)
    blur_k = max(3, int(round(min(w, h) * 0.005)) | 1)
    alpha_soft = cv2.GaussianBlur(alpha_full, (blur_k, blur_k), 0)
    # Crisp interior, soft edge
    alpha_out = np.clip((alpha_soft.astype(np.float32) - 24.0) * (255.0 / 210.0), 0, 255).astype(
        np.uint8
    )
    return alpha_out


def _keep_central_component_and_fill(mask: np.ndarray) -> np.ndarray:
    h, w = mask.shape[:2]
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel, iterations=1)
    opened = cv2.morphologyEx(closed, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8), iterations=1)

    num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(opened, connectivity=8)
    if num_labels <= 1:
        return opened

    cx, cy = w * 0.5, h * 0.5
    best_label = 0
    best_score = -1.0
    for label_id in range(1, num_labels):
        area = float(stats[label_id, cv2.CC_STAT_AREA])
        if area < (h * w) * 0.004:
            continue
        lx, ly = centroids[label_id]
        dist_norm = np.hypot((lx - cx) / max(1.0, w), (ly - cy) / max(1.0, h))
        score = area * max(0.15, 1.25 - dist_norm)
        if score > best_score:
            best_score = score
            best_label = label_id

    if best_label == 0:
        return opened

    selected = np.where(labels == best_label, 255, 0).astype(np.uint8)

    # Fill interior holes using external contours
    contours, _ = cv2.findContours(selected, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    filled = np.zeros_like(selected)
    cv2.drawContours(filled, contours, -1, 255, thickness=cv2.FILLED)
    return filled


def _decontaminate_edges(bgr: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """Reduces background color bleed on semi-transparent boundary pixels."""
    edge_band = (alpha > 8) & (alpha < 235)
    if not np.any(edge_band):
        return bgr
    solid_fg = alpha >= 235
    if not np.any(solid_fg):
        return bgr
    blurred_fg = cv2.GaussianBlur(bgr, (9, 9), 0)
    out = bgr.copy()
    out[edge_band] = blurred_fg[edge_band]
    return out


def _center_and_pad_bgra(bgra: np.ndarray, *, output_size: int = 768) -> np.ndarray:
    alpha = bgra[:, :, 3]
    ys, xs = np.where(alpha > 20)
    if len(xs) == 0 or len(ys) == 0:
        return cv2.resize(bgra, (output_size, output_size), interpolation=cv2.INTER_AREA)

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    crop = bgra[y0:y1, x0:x1]
    ch, cw = crop.shape[:2]

    usable = int(round(output_size * 0.80))
    scale = min(float(usable) / max(1, cw), float(usable) / max(1, ch))
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))

    resized = cv2.resize(crop, (nw, nh), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    canvas = np.zeros((output_size, output_size, 4), dtype=np.uint8)
    ox = (output_size - nw) // 2
    oy = (output_size - nh) // 2
    canvas[oy : oy + nh, ox : ox + nw] = resized
    return canvas
