import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


source, target = map(Path, sys.argv[-2:])
objects = json.loads(source.read_text(encoding="utf-8"))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
render = scene.render
video = target.suffix == ".mp4"
render.engine = "CYCLES"
render.threads_mode = "FIXED"
render.threads = 8
scene.cycles.device = "CPU"
scene.cycles.samples = 3 if video else 16
scene.cycles.max_bounces = 2
scene.cycles.use_denoising = False
render.resolution_percentage = 100
render.resolution_x, render.resolution_y = (640, 360) if video else (1280, 720)
render.fps = 12
scene.frame_end = 10 * render.fps
scene.world = bpy.data.worlds.new("Studio")
scene.world.color = (0.55, 0.59, 0.62)

corners = []
for item in objects:
    horizontal, vertical, depth = item["position"]
    if item["shape"] == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32)
        bpy.ops.object.shade_smooth()
    elif item["shape"] == "cylinder":
        bpy.ops.mesh.primitive_cylinder_add(vertices=48)
    elif item["shape"] == "cone":
        bpy.ops.mesh.primitive_cone_add(vertices=48)
    elif item["shape"] == "box":
        bpy.ops.mesh.primitive_cube_add()
    else:
        raise ValueError("Unsupported shape")
    mesh = bpy.context.object
    mesh.name = item["name"]
    mesh["scene_id"] = item["id"]
    mesh.hide_select = item["locked"]
    mesh.location = (horizontal, -depth, vertical)
    width, height, length = item["size"]
    mesh.dimensions = (width, length, height)
    material = bpy.data.materials.new(mesh.name)
    rgb = [component / 255 for component in bytes.fromhex(item["color"][1:])]
    material.diffuse_color = [value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in rgb] + [1]
    material.use_nodes = True
    shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = material.diffuse_color
    mesh.data.materials.append(material)
    corners.extend([mesh.location - mesh.dimensions / 2, mesh.location + mesh.dimensions / 2])

lower, upper = (Vector(reduce(axis) for axis in zip(*corners)) for reduce in (min, max))
center = (lower + upper) / 2
radius = (upper - lower).length / 2
bpy.ops.object.light_add(type="AREA", location=center + Vector((2, -3, 4)) * radius)
light = bpy.context.object
light.data.energy = 480 * radius ** 2
light.data.size = 4 * radius
light.rotation_euler = (center - light.location).to_track_quat("-Z", "Y").to_euler()
bpy.ops.object.empty_add(location=center)
pivot = bpy.context.object
bpy.ops.object.camera_add()
camera = scene.camera = bpy.context.object
camera.parent = pivot
camera.location = Vector((4, -6, 3)).normalized() * radius * 4.2
camera.rotation_euler = (-camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.lens = 31
camera.data.clip_start = radius / 100
camera.data.clip_end = radius * 10
for frame in range(scene.frame_end + 1):
    pivot.rotation_euler.z = math.tau * frame / scene.frame_end
    pivot.keyframe_insert(data_path="rotation_euler", index=2, frame=frame + 1)
scene.frame_set(1)

if target.suffix == ".blend":
    bpy.ops.wm.save_as_mainfile(filepath=str(target))
else:
    render.filepath = str(target)
    render.use_file_extension = False
    if video:
        if hasattr(render.image_settings, "media_type"):
            render.image_settings.media_type = "VIDEO"
        render.image_settings.file_format = "FFMPEG"
        render.ffmpeg.format = "MPEG4"
        render.ffmpeg.codec = "H264"
    else:
        render.image_settings.file_format = "PNG"
    bpy.ops.render.render(animation=video, write_still=not video)
