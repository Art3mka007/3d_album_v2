from __future__ import annotations

import json
import struct
from pathlib import Path


def _pad4(data: bytes, pad_byte: bytes = b"\x00") -> bytes:
    rem = len(data) % 4
    if rem == 0:
        return data
    return data + pad_byte * (4 - rem)


def build_textured_showcase_glb(
    *,
    output_glb: Path,
    front_texture_path: Path | None = None,
    accent_hex: str = "#D96B43",
) -> Path:
    """
    Pure-Python glTF 2.0 (.glb) binary generator creating a museum showcase prism
    with the captured front view embedded as a real PNG texture (or clean PBR color).
    Three.js GLTFLoader loads this directly without external tools.
    """
    # 24 vertices (4 per face of a clean museum display block) for sharp normals & UVs
    hx, hy, hz = 0.42, 0.45, 0.24
    y0, y1 = 0.08, 0.08 + hy * 2

    positions = [
        # Front (+Z)
        -hx, y0, hz,   hx, y0, hz,   hx, y1, hz,  -hx, y1, hz,
        # Back (-Z)
         hx, y0, -hz, -hx, y0, -hz, -hx, y1, -hz,  hx, y1, -hz,
        # Right (+X)
         hx, y0, hz,   hx, y0, -hz,  hx, y1, -hz,  hx, y1, hz,
        # Left (-X)
        -hx, y0, -hz, -hx, y0, hz,  -hx, y1, hz,  -hx, y1, -hz,
        # Top (+Y)
        -hx, y1, hz,   hx, y1, hz,   hx, y1, -hz, -hx, y1, -hz,
        # Bottom (-Y)
        -hx, y0, -hz,  hx, y0, -hz,  hx, y0, hz,  -hx, y0, hz,
    ]
    normals = [
        0, 0, 1,   0, 0, 1,   0, 0, 1,   0, 0, 1,
        0, 0, -1,  0, 0, -1,  0, 0, -1,  0, 0, -1,
        1, 0, 0,   1, 0, 0,   1, 0, 0,   1, 0, 0,
        -1, 0, 0, -1, 0, 0,  -1, 0, 0,  -1, 0, 0,
        0, 1, 0,   0, 1, 0,   0, 1, 0,   0, 1, 0,
        0, -1, 0,  0, -1, 0,  0, -1, 0,  0, -1, 0,
    ]
    uvs = [
        0, 1,  1, 1,  1, 0,  0, 0,
        0, 1,  1, 1,  1, 0,  0, 0,
        0, 1,  1, 1,  1, 0,  0, 0,
        0, 1,  1, 1,  1, 0,  0, 0,
        0, 1,  1, 1,  1, 0,  0, 0,
        0, 1,  1, 1,  1, 0,  0, 0,
    ]
    indices = []
    for face in range(6):
        base = face * 4
        indices.extend([base, base + 1, base + 2, base, base + 2, base + 3])

    pos_bytes = struct.pack(f"<{len(positions)}f", *positions)
    norm_bytes = struct.pack(f"<{len(normals)}f", *normals)
    uv_bytes = struct.pack(f"<{len(uvs)}f", *uvs)
    idx_bytes = struct.pack(f"<{len(indices)}H", *indices)

    tex_bytes = b""
    if front_texture_path and front_texture_path.exists():
        # Convert/resize to compact PNG (max 512px) so GLB stays lightweight
        from PIL import Image
        import io

        with Image.open(front_texture_path) as im:
            im = im.convert("RGBA")
            im.thumbnail((512, 512))
            buf = io.BytesIO()
            im.save(buf, format="PNG", optimize=True)
            tex_bytes = buf.getvalue()

    bin_parts = [pos_bytes, norm_bytes, uv_bytes, idx_bytes]
    offsets: list[tuple[int, int]] = []
    cursor = 0
    for part in bin_parts:
        offsets.append((cursor, len(part)))
        cursor += len(part)

    tex_offset = cursor
    tex_len = len(tex_bytes)
    raw_bin = _pad4(b"".join(bin_parts) + tex_bytes, b"\x00")

    buffer_views = [
        {"buffer": 0, "byteOffset": offsets[0][0], "byteLength": offsets[0][1], "target": 34962},
        {"buffer": 0, "byteOffset": offsets[1][0], "byteLength": offsets[1][1], "target": 34962},
        {"buffer": 0, "byteOffset": offsets[2][0], "byteLength": offsets[2][1], "target": 34962},
        {"buffer": 0, "byteOffset": offsets[3][0], "byteLength": offsets[3][1], "target": 34963},
    ]

    if tex_len > 0:
        buffer_views.append(
            {"buffer": 0, "byteOffset": tex_offset, "byteLength": tex_len}
        )

    r, g, b = _hex_to_rgb01(accent_hex)
    material: dict = {
        "name": "ShowcaseMaterial",
        "pbrMetallicRoughness": {
            "baseColorFactor": [1.0, 1.0, 1.0, 1.0] if tex_len > 0 else [r, g, b, 1.0],
            "metallicFactor": 0.08,
            "roughnessFactor": 0.55,
        },
    }
    if tex_len > 0:
        material["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 0}

    gltf: dict = {
        "asset": {"version": "2.0", "generator": "3D-Album-Backend-GLB"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "SouvenirModel"}],
        "meshes": [
            {
                "primitives": [
                    {
                        "attributes": {"POSITION": 0, "NORMAL": 1, "TEXCOORD_0": 2},
                        "indices": 3,
                        "material": 0,
                    }
                ]
            }
        ],
        "materials": [material],
        "buffers": [{"byteLength": len(raw_bin)}],
        "bufferViews": buffer_views,
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": 24,
                "type": "VEC3",
                "min": [-hx, y0, -hz],
                "max": [hx, y1, hz],
            },
            {"bufferView": 1, "componentType": 5126, "count": 24, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5126, "count": 24, "type": "VEC2"},
            {"bufferView": 3, "componentType": 5123, "count": len(indices), "type": "SCALAR"},
        ],
    }

    if tex_len > 0:
        gltf["images"] = [{"bufferView": 4, "mimeType": "image/png"}]
        gltf["samplers"] = [{"magFilter": 9729, "minFilter": 9987}]
        gltf["textures"] = [{"sampler": 0, "source": 0}]

    json_bytes = _pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(raw_bin)

    header = struct.pack("<III", 0x46546C67, 2, total_len)
    json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    bin_chunk = struct.pack("<II", len(raw_bin), 0x004E4942) + raw_bin

    output_glb.parent.mkdir(parents=True, exist_ok=True)
    output_glb.write_bytes(header + json_chunk + bin_chunk)
    return output_glb


def _hex_to_rgb01(hex_color: str) -> tuple[float, float, float]:
    s = hex_color.strip().lstrip("#")
    if len(s) != 6:
        return (0.85, 0.42, 0.26)
    return (int(s[0:2], 16) / 255.0, int(s[2:4], 16) / 255.0, int(s[4:6], 16) / 255.0)
