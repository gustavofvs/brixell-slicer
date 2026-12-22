"""Renders the app's banner art from real 3D scenes (Blender Cycles).

    pip install bpy pillow numpy       # Blender as a Python module, needs Python 3.13
    python scripts/render-banners.py --benchy benchy.stl --out /tmp/banners \
        [--scene home] [--theme dark] [--scale 0.5] [--samples 160]
    # writes the .webp files the app uses; copy them to apps/desktop/src/assets/banners

The motif: a part is solid plastic up to the layer being printed and liquid
glass above it, with the current layer glowing. The left side of every banner
stays calm because the app writes its own text there. No text in the images.
Units: Brix is 2 wide. Z up, camera looks towards +Y.
"""

import argparse
import math
from pathlib import Path

import bpy  # first: it registers bmesh and mathutils
import bmesh
from mathutils import Vector
import numpy as np
from PIL import Image, ImageChops, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
BRIX = ROOT / "apps/desktop/src/assets/brand/brix.glb"

args = argparse.ArgumentParser()
args.add_argument("--benchy", required=True)
args.add_argument("--out", required=True)
args.add_argument("--scene", default="all")
args.add_argument("--theme", default="all")
args.add_argument("--scale", type=float, default=1.0)
args.add_argument("--samples", type=int, default=160)
args = args.parse_args()

BLUE, SKY, ORANGE, CREAM, TEAL = "#2563eb", "#8fb4f7", "#f2703a", "#efece2", "#48c9b6"
HOT = "#ff8a3d"  # plastic that just left the nozzle


def linear(color):
    rgb = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*[c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb], 1)


def principled(name, color, **inputs):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = linear(color)
    for key, value in inputs.items():
        bsdf.inputs[key.replace("_", " ")].default_value = value
    return mat, bsdf


def plastic(color, layer=0.034):
    """Printed plastic: silky, with the ridges of the layers as a bump along Z."""
    mat, bsdf = principled("Plastic", color, Roughness=0.36, Coat_Weight=0.25, Coat_Roughness=0.25)
    if layer:
        tree = mat.node_tree
        geo = tree.nodes.new("ShaderNodeNewGeometry")
        split = tree.nodes.new("ShaderNodeSeparateXYZ")
        mul = tree.nodes.new("ShaderNodeMath")
        mul.operation = "MULTIPLY"
        mul.inputs[1].default_value = math.pi / layer
        sine = tree.nodes.new("ShaderNodeMath")
        sine.operation = "SINE"
        ridge = tree.nodes.new("ShaderNodeMath")
        ridge.operation = "ABSOLUTE"
        bump = tree.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.55
        bump.inputs["Distance"].default_value = layer * 0.45
        tree.links.new(geo.outputs["Position"], split.inputs[0])
        tree.links.new(split.outputs["Z"], mul.inputs[0])
        tree.links.new(mul.outputs[0], sine.inputs[0])
        tree.links.new(sine.outputs[0], ridge.inputs[0])
        tree.links.new(ridge.outputs[0], bump.inputs["Height"])
        tree.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def matte(color, roughness=0.5):
    return principled("Matte", color, Roughness=roughness, Coat_Weight=0.15, Coat_Roughness=0.3)[0]


def glass(tint="#dcebff", roughness=0.03):
    return principled("Glass", tint, Roughness=roughness, Transmission_Weight=1.0, IOR=1.32, Coat_Weight=0.4, Coat_Roughness=0.02)[0]


def glow(color, strength):
    return principled("Glow", color, Emission_Color=linear(color), Emission_Strength=strength)[0]


# --- geometry -------------------------------------------------------------


def put(name, bm, mat, at=(0, 0, 0), turn=0.0, smooth=True, bevel=0.0):
    mesh = bpy.data.meshes.new(name)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(mat)
    obj.location = at
    obj.rotation_euler.z = turn
    if bevel:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width, mod.segments, mod.limit_method = bevel, 6, "ANGLE"
    if smooth:
        for face in mesh.polygons:
            face.use_smooth = True
        mod = obj.modifiers.new("Normals", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
    return obj


def slab(size, mat, at, turn=0.0, corner=0.3, bevel=0.06, name="Slab"):
    """Rounded tile standing on z = at.z."""
    w, d, h = size
    bm = bmesh.new()
    ring = []
    for cx, cy, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(13):
            a = math.radians(start + i * 7.5)
            ring.append((cx * (w / 2 - corner) + corner * math.cos(a), cy * (d / 2 - corner) + corner * math.sin(a)))
    low = [bm.verts.new((x, y, 0)) for x, y in ring]
    top = [bm.verts.new((x, y, h)) for x, y in ring]
    bm.faces.new(low)
    bm.faces.new(top)
    for i in range(len(ring)):
        j = (i + 1) % len(ring)
        bm.faces.new((low[i], low[j], top[j], top[i]))
    return put(name, bm, mat, at, turn, bevel=bevel)


def revolve(profile, mat, at=(0, 0, 0), sides=96, shape=lambda a, z: 1.0, twist=0.0, close=False, name="Lathe"):
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        ring = []
        for i in range(sides):
            a = 2 * math.pi * i / sides
            rr = r * shape(a, z)
            ring.append(bm.verts.new((rr * math.cos(a + twist * z), rr * math.sin(a + twist * z), z)))
        rings.append(ring)
    pairs = list(zip(rings, rings[1:]))
    if close:
        pairs.append((rings[-1], rings[0]))
    else:
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1])
    for a, b in pairs:
        for i in range(sides):
            j = (i + 1) % sides
            bm.faces.new((a[i], a[j], b[j], b[i]))
    return put(name, bm, mat, at)


def tube(points, radius, mat, cyclic=False, at=(0, 0, 0), name="Tube"):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.bevel_depth, curve.bevel_resolution = radius, 8
    curve.use_fill_caps = True
    spline = curve.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for p, co in zip(spline.points, points):
        p.co = (*co, 1)
    spline.use_cyclic_u = cyclic
    spline.use_smooth = True
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    curve.materials.append(mat)
    obj.location = at
    return obj


def printing(source, cut, low, high, line):
    """Splits `source` (mesh object, world space applied) at z = cut: plastic below, glass above, glowing outline."""
    halves = []
    for upper in (False, True):
        bm = bmesh.new()
        bm.from_mesh(source.data)
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        z = cut + (0.02 if upper else 0)
        res = bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, z), plane_no=(0, 0, 1), clear_outer=not upper, clear_inner=upper)
        rim = [e for e in res["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
        if not upper:
            curve = bpy.data.meshes.new("Rim")
            edge_bm = bmesh.new()
            seen = {}
            for e in rim:
                vs = [seen.setdefault(v.index if v.index >= 0 else id(v), None) or v for v in e.verts]
                pair = []
                for v in vs:
                    key = tuple(round(c, 5) for c in v.co)
                    if key not in seen:
                        seen[key] = edge_bm.verts.new(v.co)
                    pair.append(seen[key])
                if pair[0] != pair[1] and not edge_bm.edges.get(pair):
                    edge_bm.edges.new(pair)
            edge_bm.to_mesh(curve)
            edge_bm.free()
            rim_obj = bpy.data.objects.new("Rim", curve)
            bpy.context.collection.objects.link(rim_obj)
            bpy.context.view_layer.objects.active = rim_obj
            bpy.ops.object.select_all(action="DESELECT")
            rim_obj.select_set(True)
            bpy.ops.object.convert(target="CURVE")
            rim_obj = bpy.context.view_layer.objects.active
            rim_obj.data.bevel_depth = 0.016
            rim_obj.data.bevel_resolution = 3
            rim_obj.data.materials.append(line)
            rim_obj.location.z = 0.008
            halves.append(rim_obj)
        bmesh.ops.triangle_fill(bm, edges=rim, use_beauty=True)
        half = put("Upper" if upper else "Lower", bm, high if upper else low, smooth=False)
        half.data.shade_smooth()
        bpy.context.view_layer.objects.active = half
        halves.append(half)
    bpy.data.objects.remove(source)
    return halves


def benchy(length, at, turn, mat, name="Benchy"):
    bpy.ops.wm.stl_import(filepath=args.benchy)
    obj = bpy.context.object
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    xs, ys, zs = ([v.co[i] for v in bm.verts] for i in range(3))
    scale = length / max(max(xs) - min(xs), max(ys) - min(ys))
    centre = Vector(((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, min(zs)))
    c, s = math.cos(turn), math.sin(turn)
    for v in bm.verts:
        p = (v.co - centre) * scale
        v.co = (p.x * c - p.y * s + at[0], p.x * s + p.y * c + at[1], p.z + at[2])
    bm.to_mesh(mesh)
    bm.free()
    obj.matrix_world.identity()
    obj.name = name
    mesh.materials.clear()
    mesh.materials.append(mat)
    mesh.shade_smooth()
    mesh.set_sharp_from_angle(angle=math.radians(35))
    return obj


def gear(teeth, radius, depth, mat, at, name="Gear"):
    bm = bmesh.new()
    outer, step = [], 2 * math.pi / teeth
    for i in range(teeth):
        for f, r in ((-0.3, 0.84), (-0.17, 1), (0.17, 1), (0.3, 0.84)):
            outer.append((radius * r * math.cos((i + f) * step), radius * r * math.sin((i + f) * step)))
    n = len(outer)
    inner = [(radius * 0.36 * math.cos(2 * math.pi * i / n - 0.3 * step), radius * 0.36 * math.sin(2 * math.pi * i / n - 0.3 * step)) for i in range(n)]
    grid = [[bm.verts.new((x, y, z)) for x, y in loop] for loop, z in ((outer, 0), (outer, depth), (inner, depth), (inner, 0))]
    for k in range(4):
        a, b = grid[k], grid[(k + 1) % 4]
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    return put(name, bm, mat, at, bevel=0.025)


def brix(at, scale, yaw, eyes="Happy", arms=(0.96, 0.96), roll=0.0, pitch=0.0):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(BRIX))
    parts = {o.name.split(".")[0]: o for o in set(bpy.data.objects) - before}
    for name, part in parts.items():
        if name.startswith(("Eye", "Mouth")) and not name.startswith(("Eye" + eyes, "Mouth" + eyes)):
            bpy.data.objects.remove(part)
    root = parts["Brix"]
    root.rotation_mode = "XYZ"
    root.location, root.scale, root.rotation_euler = at, (scale,) * 3, (pitch, roll, yaw)
    for name, sign, angle in (("ArmL", 1, arms[0]), ("ArmR", -1, arms[1])):
        parts[name].rotation_mode = "XYZ"
        parts[name].rotation_euler = (0, sign * angle, 0)
    for mat in bpy.data.materials:
        if mat.name.startswith("BrixGlow"):
            mat.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 2.2
    return root


# --- stage ----------------------------------------------------------------

THEMES = {
    "dark": {"floor": "#2b2c31", "world": "#23252c", "power": 0.55, "key": 620, "fill": 260, "rim": 620, "wash": 900, "lift": 0.42, "wash_color": "#5f8df5"},
    "light": {"floor": "#eceef3", "world": "#f4f6fb", "power": 0.8, "key": 420, "fill": 160, "rim": 200, "wash": 420, "lift": 0.3, "wash_color": "#9fc0ff"},
}


def area(at, target, size, power, color="#ffffff"):
    light = bpy.data.lights.new("Area", "AREA")
    light.shape, light.size, light.size_y = "RECTANGLE", size[0], size[1]
    light.energy, light.color = power, linear(color)[:3]
    obj = bpy.data.objects.new("Area", light)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    return obj


def stage(theme, x, cutout=False):
    """Studio sweep, softboxes and world for `theme`, lit around `x`. A cutout keeps only the shadow."""
    look = THEMES[theme]
    bm = bmesh.new()
    outline = [(-14, 0), (5, 0)] + [(5 + 4 * math.sin(a * math.pi / 40), 4 - 4 * math.cos(a * math.pi / 40)) for a in range(1, 21)] + [(9, 18)]
    left = [bm.verts.new((-40, y, z)) for y, z in outline]
    right = [bm.verts.new((40, y, z)) for y, z in outline]
    for i in range(len(outline) - 1):
        bm.faces.new((left[i], right[i], right[i + 1], left[i + 1]))
    sweep = put("Sweep", bm, principled("Floor", look["floor"], Roughness=0.45 if theme == "dark" else 0.6, Emission_Color=linear(look["floor"]), Emission_Strength=look["lift"])[0])
    sweep.is_shadow_catcher = cutout
    scene = bpy.context.scene
    scene.render.film_transparent = cutout
    scene.cycles.film_transparent_glass = cutout
    world = bpy.data.worlds.new("World")
    scene.world = world
    world.use_nodes = True
    node = world.node_tree.nodes["Background"]
    node.inputs[0].default_value, node.inputs[1].default_value = linear(look["world"]), look["power"]
    focus = (x, 0, 1)
    area((x - 4, -4.5, 7), focus, (4, 3), look["key"], "#fff6ec")
    area((x + 5.5, -3, 3.5), focus, (1.2, 5), look["fill"], "#e3ecff")
    area((x + 1.5, 4.2, 5.5), focus, (6, 1.2), look["rim"], "#cfdfff" if theme == "dark" else "#ffffff")
    if cutout:
        area((x - 5, 3, 2.5), focus, (1.5, 5), look["rim"], "#cfdfff")
    else:
        # Light on the wall behind the subject: the app's glass panels need something to bend.
        area((x + 3.5, 5.5, 7), (x + 3.2, 9, 2.6), (2.5, 2.5), look["wash"], look["wash_color"])
        area((x + 7, 5.5, 1.5), (x + 6.5, 9, 3.4), (1.5, 1.5), look["wash"] * 0.3, "#ffb48a")


APP_BACKGROUND = {"dark": (0x16, 0x16, 0x17), "light": (0xF4, 0xF4, 0xF6)}


def melt(picture, theme):
    """Fades the left side into the app's background, where the title sits. Noise hides the banding."""
    pixels = np.asarray(picture, float)
    t = np.clip(np.arange(picture.width) / (picture.width * 0.42), 0, 1)
    mask = (0.92 * (1 - t * t * (3 - 2 * t)))[None, :, None]
    noise = np.random.default_rng(7).normal(0, 0.9, pixels.shape[:2])[..., None]
    mixed = pixels * (1 - mask) + np.array(APP_BACKGROUND[theme]) * mask + noise * mask
    return Image.fromarray(np.clip(mixed + 0.5, 0, 255).astype("uint8"))


def shoot(name, theme, size, at, target, lens, limit=140):
    """Renders `size` pixels and saves the lightest webp that still looks clean, under `limit` KB."""
    cam = bpy.data.cameras.new("Camera")
    cam.lens = lens
    obj = bpy.data.objects.new("Camera", cam)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    scene = bpy.context.scene
    scene.camera = obj
    scene.render.engine = "CYCLES"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = scene.cycles.transmission_bounces = 12
    scene.cycles.caustics_refractive = False
    scene.cycles.sample_clamp_indirect = 6
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.resolution_x, scene.render.resolution_y = (round(v * args.scale) for v in size)
    path = Path(args.out) / f"{name}-{theme}.png"
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    picture = Image.open(path)
    if scene.render.film_transparent:
        # The shadow never quite reaches zero; fade it so the edge of the image is invisible.
        w, h = picture.size
        fade = Image.new("L", (w, h), 0)
        fade.paste(255, (w // 16, h // 16, w - w // 16, h - h // 16))
        fade = fade.filter(ImageFilter.GaussianBlur(w / 48))
        alpha = picture.getchannel("A").point(lambda a: max(0, round((a - 9) * 255 / 246)))
        picture.putalpha(ImageChops.multiply(alpha, fade))
    else:
        picture = picture.convert("RGB")
        if theme == "light":
            picture = picture.point(lambda v: min(255, round(v * 1.07)))
        if name in ("home", "library"):
            picture = melt(picture, theme)
    picture.save(path)
    for quality in range(90, 40, -4):
        picture.save(path.with_suffix(".webp"), quality=quality, method=4)
        if path.with_suffix(".webp").stat().st_size <= limit * 1000:
            break


# --- scenes ---------------------------------------------------------------


def plate(at, size, theme, turn=0.0):
    slab((size, size * 0.8, 0.1), matte("#1c1e23" if theme == "dark" else "#3a3d46", 0.62), at, turn, corner=0.22, bevel=0.03, name="Plate")


def boat_scene(theme):
    """Brix watches a boat being printed: plastic below the layer, liquid glass above."""
    stage(theme, 1)
    plate((1.0, 0.1, 0), 3.5, theme, math.radians(-22))
    boat = benchy(2.75, (0.75, -0.1, 0.1), math.radians(-38), plastic(BLUE))
    printing(boat, 0.9, plastic(BLUE), glass("#dbe8ff"), glow(HOT, 5))
    brix((2.35, 0.75, 1.84), 0.52, math.radians(-30), "Happy", (0.5, 1.15), roll=math.radians(5))


def home(theme):
    """Brix floats over the stern: the app has its title on the left and a glass panel over the right quarter."""
    stage(theme, 1)
    plate((1.0, 0.1, 0), 3.2, theme, math.radians(-22))
    boat = benchy(2.6, (1.0, -0.1, 0.1), math.radians(-38), plastic(BLUE))
    printing(boat, 0.86, plastic(BLUE), glass("#dbe8ff"), glow(HOT, 5))
    brix((-0.12, -0.35, 1.72), 0.42, math.radians(24), "Happy", (1.15, 0.45), roll=math.radians(-6))
    shoot("home", theme, (2400, 900), (0, -13.5, 4.1), (0, 0, 1.22), 52)


def cover(theme):
    """The same scene at 2:1 for the README and GitHub's social preview; the title is added on top."""
    boat_scene(theme)
    shoot("cover", theme, (1280, 640), (-0.75, -13.5, 4.1), (-0.75, 0, 1.45), 60)


def post(theme):
    """Square, for social posts; the title goes in the calm top third."""
    boat_scene(theme)
    shoot("post", theme, (1080, 1080), (1.05, -13.5, 4.1), (1.15, 0, 1.85), 98)


def story(theme):
    """Vertical, for stories and shorts."""
    boat_scene(theme)
    shoot("story", theme, (1080, 1920), (1.05, -13.5, 4.1), (1.05, 0, 2.3), 62)


def channel(theme):
    """YouTube channel art: everything important sits in the middle 1546x423."""
    boat_scene(theme)
    shoot("channel", theme, (2560, 1440), (-0.55, -13.5, 4.1), (-0.55, 0, 1.4), 31)


def library(theme):
    """A row of printed models on tiles, one of them still glass."""
    stage(theme, 3)
    tiles = [(0.0, 0.3, SKY, 0.28), (1.65, -0.2, CREAM, 0.42), (3.3, 0.25, ORANGE, 0.24), (4.95, -0.2, BLUE, 0.5), (6.6, 0.3, CREAM, 0.32)]
    for x, y, color, h in tiles:
        slab((1.42, 1.42, h), matte(color, 0.45), (x, y, 0), corner=0.28, bevel=0.06)
    vase = [(0.36, 0), (0.52, 0.3), (0.58, 0.65), (0.46, 1.05), (0.3, 1.4), (0.38, 1.66)]
    smooth = []
    for (r0, z0), (r1, z1) in zip(vase, vase[1:]):
        smooth += [(r0 + (r1 - r0) * (3 * t * t - 2 * t**3), z0 + (z1 - z0) * t) for t in (i / 14 for i in range(15))]
    smooth += [(0.34, 1.66), (0.26, 1.4), (0.3, 1.2)]
    revolve(smooth, plastic(CREAM, 0.03), (0.0, 0.3, 0.28), 180, lambda a, z: 1 + 0.07 * math.cos(9 * a), 0.9)
    gear(14, 0.62, 0.36, plastic(BLUE, 0.03), (1.65, -0.2, 0.42))
    gear(10, 0.42, 0.34, plastic(ORANGE, 0.03), (1.65, -0.2, 0.79))
    benchy(1.55, (3.3, 0.25, 0.24), math.radians(-28), glass("#d9e8ff"))
    knot = []
    for i in range(400):
        a = 2 * math.pi * i / 400
        r = 0.36 + 0.145 * math.cos(3 * a)
        knot.append((r * math.cos(2 * a), 0.17 * math.sin(3 * a), r * math.sin(2 * a)))
    tube(knot, 0.105, plastic(TEAL, 0.03), cyclic=True, at=(4.95, -0.2, 0.5 + 0.6))
    planter = [(0.36, 0), (0.5, 0.25), (0.58, 0.65), (0.58, 0.85), (0.5, 0.85), (0.44, 0.4)]
    revolve(planter, plastic(SKY, 0.03), (6.6, 0.3, 0.32), 8)
    shoot("library", theme, (2400, 480), (0, -16.5, 4.6), (0, 0, 0.92), 41)


def empty_library(theme):
    """No models yet: Brix waves beside a boat that is only glass."""
    stage(theme, 0, cutout=True)
    plate((-0.35, 0, 0), 2.9, theme, math.radians(-16))
    benchy(2.1, (-0.6, -0.05, 0.1), math.radians(-30), glass("#cfe0ff"))
    brix((1.2, 0.2, 1.35), 0.55, math.radians(-24), "Happy", (0.4, 1.2), roll=math.radians(6))
    shoot("empty-library", theme, (960, 720), (0, -12, 3.6), (0.1, 0, 0.98), 88, 60)


def empty_queue(theme):
    """Nothing queued: Brix naps on the empty plate."""
    stage(theme, 0, cutout=True)
    plate((0, 0.1, 0), 3.4, theme, math.radians(-16))
    brix((0, 0, 0.98), 0.86, math.radians(-22), "Sleep", (2.6, 2.6), roll=math.radians(3))
    shoot("empty-queue", theme, (960, 720), (0, -12, 3.6), (0.1, 0, 0.98), 88, 60)


def empty_recent(theme):
    """No recent files: Brix with a glass block waiting for a model."""
    stage(theme, 0, cutout=True)
    slab((1.35, 1.35, 1.35), glass("#cfe0ff", 0.02), (-0.8, 0.1, 0), math.radians(-18), corner=0.3, bevel=0.12)
    lit = principled("Cog", ORANGE, Roughness=0.4, Emission_Color=linear(ORANGE), Emission_Strength=0.45)[0]
    cog = gear(12, 0.44, 0.24, lit, (-0.78, 0.2, 0.68))
    cog.rotation_euler = (math.radians(78), 0, math.radians(-18))
    brix((0.95, 0, 0.72), 0.68, math.radians(-26), "Open", (0.9, 1.2))
    shoot("empty-recent", theme, (960, 720), (0, -12, 3.6), (0.1, 0, 0.98), 88, 60)


SCENES = {"home": home, "cover": cover, "post": post, "story": story, "channel": channel, "library": library, "empty-library": empty_library, "empty-queue": empty_queue, "empty-recent": empty_recent}

Path(args.out).mkdir(parents=True, exist_ok=True)
for scene_name, build in SCENES.items():
    for theme_name in THEMES:
        if args.scene in ("all", scene_name) and args.theme in ("all", theme_name):
            bpy.ops.wm.read_factory_settings(use_empty=True)
            build(theme_name)
