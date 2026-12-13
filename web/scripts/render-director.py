import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector


source, output = map(Path, sys.argv[-2:])
plan = json.loads(source.read_text(encoding="utf-8"))
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.resolution_percentage = 100
scene.render.resolution_x = plan["width"]
scene.render.resolution_y = plan["height"]
scene.render.threads_mode = "FIXED"
scene.render.threads = 16
scene.cycles.samples = 24
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8
scene.cycles.transmission_bounces = 7
scene.cycles.sample_clamp_indirect = 4
scene.world = bpy.data.worlds.new("Daylight")
scene.world.color = (0.55, 0.62, 0.75)
scene.view_settings.look = "AgX - Medium High Contrast"
scene.unit_settings.system = "METRIC"
scene.unit_settings.length_unit = "CENTIMETERS"
materials = {}


def meters(values):
    return Vector(values) * 0.01


def material(kind, color):
    if (kind, color) in materials:
        return materials[kind, color]
    surface = bpy.data.materials.new(f"{kind} {color}")
    materials[kind, color] = surface
    surface.use_nodes = True
    tree = surface.node_tree
    shader = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
    rgb = [component / 255 for component in bytes.fromhex(color[1:])]
    surface.diffuse_color = [value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in rgb] + [1]
    shader.inputs["Base Color"].default_value = surface.diffuse_color
    shader.inputs["Roughness"].default_value = {"glass": 0.045, "steel": 0.2, "metal": 0.31, "ceramic": 0.17, "brass": 0.24, "wall": 0.7}.get(kind, 0.34)
    if kind in ("steel", "metal", "brass"):
        shader.inputs["Metallic"].default_value = 0.55 if kind == "metal" else 0.94
    if kind == "ceramic":
        shader.inputs["Coat Weight"].default_value = 0.35
    if kind == "glass":
        shader.inputs["Transmission Weight"].default_value = 1
        shader.inputs["IOR"].default_value = 1.47
    if kind == "light":
        shader.inputs["Emission Color"].default_value = surface.diffuse_color
        shader.inputs["Emission Strength"].default_value = 3
    if kind in ("stone", "wood", "wall"):
        coords = tree.nodes.new("ShaderNodeNewGeometry")
        texture = tree.nodes.new("ShaderNodeTexNoise")
        texture.inputs["Scale"].default_value = {"stone": 34, "wood": 8, "wall": 240}[kind]
        texture.inputs["Detail"].default_value = 6
        texture.inputs["Distortion"].default_value = 1.3
        tree.links.new(coords.outputs["Position"], texture.inputs["Vector"])
        ramp = tree.nodes.new("ShaderNodeValToRGB")
        for point, factor, position in zip(ramp.color_ramp.elements, [{"wall": .86, "wood": .75, "stone": .63}[kind], 1.08], [0.32, 0.53]):
            point.position = position
            point.color = [channel * factor for channel in surface.diffuse_color[:3]] + [1]
        tree.links.new(texture.outputs["Fac"], ramp.inputs["Fac"])
        tree.links.new(ramp.outputs["Color"], shader.inputs["Base Color"])
        bump = tree.nodes.new("ShaderNodeBump")
        bump.inputs["Distance"].default_value = 0.00012
        tree.links.new(texture.outputs["Fac"], bump.inputs["Height"])
        tree.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    return surface


def geometry(part):
    shape = part["shape"]
    if shape == "tube":
        curve = bpy.data.curves.new(part["name"], "CURVE")
        curve.dimensions = "3D"
        curve.bevel_depth = part["radius"] / 100
        curve.bevel_resolution = 3
        curve.use_fill_caps = True
        line = curve.splines.new("POLY")
        line.points.add(len(part["points"]) - 1)
        for point, coords in zip(line.points, part["points"]):
            point.co = (*meters(coords), 1)
        return curve
    mesh = bpy.data.meshes.new(part["name"])
    if shape == "box":
        half = meters(part["size"]) / 2
        vertices = [(right * half.x, back * half.y, up * half.z) for up in (-1, 1) for right, back in [(-1,-1),(1,-1),(1,1),(-1,1)]]
        mesh.from_pydata(vertices, [], [(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
        return mesh
    profile = part.get("profile")
    if shape == "sphere":
        profile = [(math.sin(step * math.pi / 24), -math.cos(step * math.pi / 24)) for step in range(25)]
    scale = meters(part["size"]) / 2 if shape == "sphere" else Vector((0.01, 0.01, 0.01))
    vertices, faces, previous = [], [], []
    segments = 64
    for radius, height in profile:
        ring = []
        for step in range(segments if radius > 1e-8 else 1):
            angle = step * math.tau / segments
            ring.append(len(vertices))
            vertices.append((radius * math.cos(angle) * scale.x, radius * math.sin(angle) * scale.y, height * scale.z))
        if previous:
            for step in range(segments):
                face = list(dict.fromkeys([previous[step % len(previous)], previous[(step+1) % len(previous)], ring[(step+1) % len(ring)], ring[step % len(ring)]]))
                if len(face) >= 3:
                    faces.append(face)
        previous = ring
    mesh.from_pydata(vertices, [], faces)
    mesh.polygons.foreach_set("use_smooth", [True] * len(faces))
    return mesh


for index, part in enumerate(plan["objects"]):
    obj = bpy.data.objects.new(part["name"], geometry(part))
    scene.collection.objects.link(obj)
    obj["director_index"] = index
    obj.location = meters(part["position"])
    obj.rotation_euler = [math.radians(angle) for angle in part.get("rotation", [0, 0, 0])]
    obj.data.materials.append(material(part["material"], part["color"]))
    if part.get("bevel"):
        bevel = obj.modifiers.new("Edge radius", "BEVEL")
        bevel.width = part["bevel"] / 100
        bevel.segments = 4
        bevel.harden_normals = True

view = plan["camera"]
target = meters(view["target"])
bpy.ops.object.camera_add(location=meters(view["eye"]))
camera = scene.camera = bpy.context.object
camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
camera.data.lens = view["lens"]
camera.data.clip_start = 0.005
for name, position, power, size, color in [
    ("Window", (-0.85, -0.15, 1.1), 44, 0.45, (1.0, 0.91, 0.79)),
    ("Bounce", (0.68, -1, 0.82), 16, 1.2, (0.86, 0.94, 1.0)),
    ("Rim", (0.28, 0.28, 0.92), 16, 0.45, (1, 0.95, 0.86)),
]:
    bpy.ops.object.light_add(type="AREA", location=target + Vector(position))
    lamp = bpy.context.object
    lamp.name = name
    lamp.data.energy = power
    lamp.data.size = size
    lamp.data.color = color
    lamp.rotation_euler = (target - lamp.location).to_track_quat("-Z", "Y").to_euler()

if output.suffix == ".mp4":
    render = scene.render
    scale = 640 / max(render.resolution_x, render.resolution_y)
    render.resolution_x = round(render.resolution_x * scale / 2) * 2
    render.resolution_y = round(render.resolution_y * scale / 2) * 2
    render.use_persistent_data = True
    render.fps = 24
    scene.frame_end = 6 * render.fps
    scene.cycles.samples = 2
    scene.cycles.max_bounces = 3
    offset = camera.location - target
    for frame in range(1, scene.frame_end + 1):
        progress = (frame - 1) / (scene.frame_end - 1)
        ease = progress * progress * (3 - 2 * progress)
        angle = math.radians(-22 * ease)
        cosine, sine = math.cos(angle), math.sin(angle)
        radial = Vector((offset.x * cosine - offset.y * sine, offset.x * sine + offset.y * cosine, offset.z))
        camera.location = target + radial * (1 - 0.09 * ease)
        camera.rotation_euler = (-radial).to_track_quat("-Z", "Y").to_euler()
        camera.keyframe_insert(data_path="location", frame=frame)
        camera.keyframe_insert(data_path="rotation_euler", frame=frame)
    render.filepath = str(output)
    render.use_file_extension = False
    if hasattr(render.image_settings, "media_type"):
        render.image_settings.media_type = "VIDEO"
    render.image_settings.file_format = "FFMPEG"
    render.ffmpeg.format = "MPEG4"
    render.ffmpeg.codec = "H264"
    bpy.ops.render.render(animation=True)
elif output.suffix == ".blend":
    bpy.ops.wm.save_as_mainfile(filepath=str(output))
else:
    scene.render.filepath = str(output)
    scene.render.image_settings.file_format = "PNG"
    bpy.ops.render.render(write_still=True)
