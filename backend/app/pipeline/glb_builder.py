from __future__ import annotations

import json
import struct
from pathlib import Path

from .visual_hull import VisualHullMesh


def _pad4(data: bytes, pad_byte: bytes = b"\x00") -> bytes:
    rem = len(data) % 4
    if rem == 0:
        return data
    return data + pad_byte * (4 - rem)


def build_mesh_glb(
    *,
    mesh: VisualHullMesh,
    output_glb: Path,
) -> Path:
    """
    Exports a smooth volumetric Visual Hull mesh with POSITION, NORMAL, COLOR_0,
    and triangle indices into a standard glTF 2.0 binary (.glb).
    """
    pos = mesh.positions.astype("<f4")
    norm = mesh.normals.astype("<f4")
    col = mesh.colors.astype("<f4")
    idx = mesh.indices.reshape(-1).astype("<u4")

    pos_bytes = pos.tobytes()
    norm_bytes = norm.tobytes()
    col_bytes = col.tobytes()
    idx_bytes = idx.tobytes()

    parts = [pos_bytes, norm_bytes, col_bytes, idx_bytes]
    offsets: list[tuple[int, int]] = []
    cursor = 0
    for part in parts:
        offsets.append((cursor, len(part)))
        cursor += len(part)

    raw_bin = _pad4(b"".join(parts), b"\x00")

    bmin = pos.min(axis=0).tolist()
    bmax = pos.max(axis=0).tolist()
    v_count = int(pos.shape[0])
    i_count = int(idx.shape[0])

    gltf = {
        "asset": {"version": "2.0", "generator": "3D-Album-VisualHull-GLB"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "Reconstructed3DModel"}],
        "meshes": [
            {
                "primitives": [
                    {
                        "attributes": {"POSITION": 0, "NORMAL": 1, "COLOR_0": 2},
                        "indices": 3,
                        "material": 0,
                    }
                ]
            }
        ],
        "materials": [
            {
                "name": "ReconstructedMaterial",
                "pbrMetallicRoughness": {
                    "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
                    "metallicFactor": 0.05,
                    "roughnessFactor": 0.62,
                },
            }
        ],
        "buffers": [{"byteLength": len(raw_bin)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": offsets[0][0], "byteLength": offsets[0][1], "target": 34962},
            {"buffer": 0, "byteOffset": offsets[1][0], "byteLength": offsets[1][1], "target": 34962},
            {"buffer": 0, "byteOffset": offsets[2][0], "byteLength": offsets[2][1], "target": 34962},
            {"buffer": 0, "byteOffset": offsets[3][0], "byteLength": offsets[3][1], "target": 34963},
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": v_count,
                "type": "VEC3",
                "min": [float(x) for x in bmin],
                "max": [float(x) for x in bmax],
            },
            {"bufferView": 1, "componentType": 5126, "count": v_count, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": v_count, "type": "VEC3"},
            {"bufferView": 3, "componentType": 5125, "count": i_count, "type": "SCALAR"},
        ],
    }

    json_bytes = _pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(raw_bin)

    header = struct.pack("<III", 0x46546C67, 2, total_len)
    json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    bin_chunk = struct.pack("<II", len(raw_bin), 0x004E4942) + raw_bin

    output_glb.parent.mkdir(parents=True, exist_ok=True)
    output_glb.write_bytes(header + json_chunk + bin_chunk)
    return output_glb
