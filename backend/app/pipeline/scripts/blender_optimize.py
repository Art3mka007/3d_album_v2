"""
Blender Headless Optimization & GLB Export Script (IDEF0 A4 / IDEF3 Fig. 15).

Usage:
  blender --background --python blender_optimize.py -- \
    --input /path/to/model.obj --output /path/to/model.glb \
    --max-faces 25000 --max-size-mb 15
"""
import argparse
import os
import sys

import bpy  # type: ignore


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--max-faces", type=int, default=25000)
    parser.add_argument("--max-size-mb", type=float, default=15.0)
    return parser.parse_args(argv)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_obj(filepath: str):
    if hasattr(bpy.ops.wm, "obj_import"):
        bpy.ops.wm.obj_import(filepath=filepath)
    else:
        bpy.ops.import_scene.obj(filepath=filepath)


def optimize_meshes(max_faces: int):
    for obj in list(bpy.context.scene.objects):
        if obj.type != "MESH":
            continue
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)

        # Clean loose geometry & merge close vertices (A41)
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.mesh.delete_loose()
        bpy.ops.mesh.remove_doubles(threshold=0.0005)
        bpy.ops.object.mode_set(mode="OBJECT")

        # Decimate if polygon count exceeds target (A42)
        face_count = len(obj.data.polygons)
        if face_count > max_faces and face_count > 0:
            ratio = max(0.05, min(1.0, float(max_faces) / float(face_count)))
            mod = obj.modifiers.new(name="DecimateA4", type="DECIMATE")
            mod.ratio = ratio
            bpy.ops.object.modifier_apply(modifier=mod.name)

        obj.select_set(False)


def export_glb(output_path: str, image_quality: int = 85):
    bpy.ops.export_scene.gltf(
        filepath=output_path,
        export_format="GLB",
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_image_format="JPEG" if image_quality < 95 else "AUTO",
        export_jpeg_quality=image_quality,
    )


def main():
    args = parse_args()
    clear_scene()
    import_obj(args.input)
    optimize_meshes(args.max_faces)
    export_glb(args.output, image_quality=92)

    # IDEF3 Fig. 15 J3: compress textures if GLB exceeds size limit
    max_bytes = args.max_size_mb * 1024 * 1024
    if os.path.exists(args.output) and os.path.getsize(args.output) > max_bytes:
        export_glb(args.output, image_quality=72)


if __name__ == "__main__":
    main()
