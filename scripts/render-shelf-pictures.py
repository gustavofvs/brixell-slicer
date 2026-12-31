"""Renders the pictures on the cards of Community and Plugins (Blender Cycles).

    pip install bpy pillow numpy       # Blender as a Python module, needs Python 3.13
    python scripts/render-shelf-pictures.py --benchy benchy.stl --out apps/desktop/src/assets/shelf \
        [--only vase] [--samples 128]

Each one is a printed part on a transparent background with its own shadow, so
the same file sits on the light and the dark theme. `strong` to `texture` show
what a setup is for; `inside-*` is a part cut open at that much infill, for
setups that do not say; `plugin-*` is for the plugins that ship with the app,
by their id. Units: centimeters. Z up, camera looks towards +Y.
"""

import argparse
import math
from pathlib import Path

import bpy  # first: it registers bmesh and mathutils
import bmesh
from mathutils import Vector, noise
from PIL import Image

args = argparse.ArgumentParser()
args.add_argument("--benchy", required=True)
args.add_argument("--out", required=True)
args.add_argument("--only", default="")
args.add_argument("--samples", type=int, default=128)
args = args.parse_args()

SIZE = (640, 400)
ORANGE, CREAM, BLUE, GRAY, TEAL, GREEN = "#ee6a2c", "#ece4d2", "#2f6bea", "#a9afba", "#25a99a", "#3f9d57"


def linear(color):
    rgb = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*[c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb], 1)


def plastic(color, layer=0.05, depth=0.5):
    """Printed plastic, with the ridges of the layers as a bump along Z. `layer` 0 is ironed flat."""
    mat = bpy.data.materials.new("Plastic")
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = linear(color)
    bsdf.inputs["Roughness"].default_value = 0.38 if layer else 0.2
    bsdf.inputs["Coat Weight"].default_value = 0.2
    bsdf.inputs["Coat Roughness"].default_value = 0.25
    if layer:
        geo = tree.nodes.new("ShaderNodeNewGeometry")
        split = tree.nodes.new("ShaderNodeSeparateXYZ")
        mul, sine, ridge = (tree.nodes.new("ShaderNodeMath") for _ in range(3))
        mul.operation, sine.operation, ridge.operation = "MULTIPLY", "SINE", "ABSOLUTE"
        mul.inputs[1].default_value = math.pi / layer
        bump = tree.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = depth
        bump.inputs["Distance"].default_value = layer * 0.45
        tree.links.new(geo.outputs["Position"], split.inputs[0])
        tree.links.new(split.outputs["Z"], mul.inputs[0])
        tree.links.new(mul.outputs[0], sine.inputs[0])
        tree.links.new(sine.outputs[0], ridge.inputs[0])
        tree.links.new(ridge.outputs[0], bump.inputs["Height"])
        tree.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def put(bm, mat, at=(0, 0, 0), turn=0.0, bevel=0.0, smooth=True):
    mesh = bpy.data.meshes.new("Part")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("Part", mesh)
    bpy.context.collection.objects.link(obj)
    mesh.materials.append(mat)
    obj.location = at
    obj.rotation_euler.z = turn
    if bevel:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width, mod.segments, mod.limit_method = bevel, 4, "ANGLE"
        mod.harden_normals = smooth
    if smooth:
        for face in mesh.polygons:
            face.use_smooth = True
    return obj


def rounded(w, d, r, n=10):
    """Outline of a rounded rectangle, counterclockwise."""
    out = []
    for cx, cy, a in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(n + 1):
            t = math.radians(a + 90 * i / n)
            out.append((cx * (w / 2 - r) + r * math.cos(t), cy * (d / 2 - r) + r * math.sin(t)))
    return out


def prism(loops, z0, z1):
    """Outline with holes, pulled up from z0 to z1."""
    bm = bmesh.new()
    edges = []
    for loop in loops:
        vs = [bm.verts.new((x, y, z0)) for x, y in loop]
        edges += [bm.edges.new((vs[i], vs[(i + 1) % len(vs)])) for i in range(len(vs))]
    faces = [g for g in bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=True, edges=edges)["geom"] if isinstance(g, bmesh.types.BMFace)]
    up = bmesh.ops.extrude_face_region(bm, geom=faces)["geom"]
    bmesh.ops.translate(bm, vec=(0, 0, z1 - z0), verts=[g for g in up if isinstance(g, bmesh.types.BMVert)])
    return bm


def circle(r, n=96, at=(0, 0)):
    return [(at[0] + r * math.cos(2 * math.pi * i / n), at[1] + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def turned(radius, height, rows, n, wall=0.0):
    """A body whose radius depends on the angle and the height; open on top when it has a `wall`."""
    bm = bmesh.new()

    def skin(off, base):
        rings = []
        for j in range(rows + 1):
            z = base + (height - base) * j / rows
            ring = []
            for i in range(n):
                a = 2 * math.pi * i / n
                r = radius(a, z / height) - off
                ring.append(bm.verts.new((r * math.cos(a), r * math.sin(a), z)))
            rings.append(ring)
        for lo, hi in zip(rings, rings[1:]):
            for i in range(n):
                bm.faces.new((lo[i], lo[(i + 1) % n], hi[(i + 1) % n], hi[i]))
        bm.faces.new(rings[0])
        return rings[-1]

    out = skin(0, 0)
    if wall:
        inner = skin(wall, wall)
        for i in range(n):
            bm.faces.new((out[i], out[(i + 1) % n], inner[(i + 1) % n], inner[i]))
    else:
        bm.faces.new(out)
    return bm


# --- parts ------------------------------------------------------------------


def strong():
    """A wall bracket with its two screws."""
    mat = plastic(ORANGE)
    side = [(-1.5, 0), (1.9, 0), (1.9, 0.5), (0.6, 0.62), (-0.55, 1.5), (-0.95, 2.7), (-0.95, 3.6), (-1.5, 3.6)]
    for y in (-0.85, 0.85):
        bm = bmesh.new()
        lo, hi = ([bm.verts.new((x, y + s * 0.2, z)) for x, z in side] for s in (-1, 1))
        bm.faces.new(lo)
        bm.faces.new(hi)
        for i in range(len(side)):
            j = (i + 1) % len(side)
            bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
        put(bm, mat, bevel=0.06)
    put(prism([rounded(0.5, 2.5, 0.12)], 0.01, 3.66), mat, at=(-1.42, 0, 0), bevel=0.06)
    put(prism([rounded(3.68, 2.56, 0.2)], -0.01, 0.45), mat, at=(0.17, 0, 0), bevel=0.06)
    dark = plastic("#33363d", 0)
    for z in (2.2, 3.05):
        head = put(prism([circle(0.27, 6)], 0, 0.2), dark, bevel=0.02, smooth=False)
        head.rotation_euler = (0, math.pi / 2, 0)
        head.location = (-1.16, 0, z)


def vase():
    def r(a, h):
        body = 1.0 + 0.42 * math.sin(math.pi * (h * 0.95 + 0.12)) - 0.12 * h
        return body * (1 + 0.075 * math.cos(9 * (a + h * 1.3)))

    put(turned(r, 3.9, 160, 270, wall=0.05), plastic(CREAM, 0.055))


def smooth_top():
    """A round box whose lid is flat as glass."""
    put(prism([circle(1.75)], 0, 1.15), plastic(BLUE), bevel=0.05)
    put(prism([circle(1.86)], 1.2, 1.75), plastic(BLUE), bevel=0.07)
    put(prism([circle(1.74)], 1.7, 1.757), plastic(BLUE, 0), bevel=0.004)


def draft():
    """The boat everyone prints first, in layers thick enough to count."""
    bpy.ops.wm.stl_import(filepath=args.benchy)
    obj = bpy.context.object
    low = [min(v.co[i] for v in obj.data.vertices) for i in range(3)]
    high = [max(v.co[i] for v in obj.data.vertices) for i in range(3)]
    k = 4.4 / (high[0] - low[0])
    for v in obj.data.vertices:
        v.co = Vector(((v.co.x - (low[0] + high[0]) / 2) * k, (v.co.y - (low[1] + high[1]) / 2) * k, (v.co.z - low[2]) * k))
    obj.data.materials.clear()
    obj.data.materials.append(plastic(GRAY, 0.115, 0.95))
    obj.rotation_euler.z = math.radians(8)


def fit(box=TEAL, top=CREAM):
    """A box with its lid leaning on it."""
    put(prism([rounded(2.9, 2.1, 0.35), rounded(2.6, 1.8, 0.22)], 0, 1.5), plastic(box), at=(-0.45, 0.15, 0), bevel=0.03)
    put(prism([rounded(2.8, 2.0, 0.3)], 0.01, 0.15), plastic(box), at=(-0.45, 0.15, 0))
    lid = put(prism([rounded(2.9, 2.1, 0.35)], 0, 0.22), plastic(top), bevel=0.05)
    lip = put(prism([rounded(2.54, 1.74, 0.2), rounded(2.3, 1.5, 0.12)], -0.24, 0), plastic(top), bevel=0.02)
    for part in (lid, lip):
        part.location = (0.35, 0.05, 2.12)
        part.rotation_euler = (0, math.radians(-17), 0)


def texture():
    """A knob with a rough grip and a smooth cap."""

    def r(a, h):
        p = Vector((math.cos(a) * 11, math.sin(a) * 11, h * 27))
        return 1.4 + 0.045 * noise.noise(p) + 0.03 * noise.noise(p * 2.3)

    put(turned(r, 2.2, 150, 460), plastic(GREEN, 0.05, 0.3))
    put(prism([circle(1.4)], 2.15, 2.42), plastic(GREEN), bevel=0.06)
    put(prism([circle(0.5)], 2.4, 2.5), plastic(CREAM), bevel=0.03)


def inside(percent, color):
    """A part stopped halfway: walls outside, infill inside, and a corner already closed."""

    def make():
        mat = plastic(color)
        w, d, h, wall = 3.7, 2.7, 1.5, 0.24
        put(prism([rounded(w, d, 0.45), rounded(w - 2 * wall, d - 2 * wall, 0.45 - wall)], 0, h), mat, bevel=0.02)
        put(prism([rounded(w - 0.1, d - 0.1, 0.4)], 0.01, 0.12), mat)
        line = 0.075
        step = 2 * line / (percent / 100)
        iw, id_ = w - 2 * wall + 0.06, d - 2 * wall + 0.06
        for way in (1, -1):
            for i in range(-60, 61):
                c = i * step * math.sqrt(2)
                # y = way * x + c inside the inner rectangle, kept off the round corners
                xs = sorted((way * (-id_ / 2 - c), way * (id_ / 2 - c)))
                x0, x1 = max(-iw / 2, xs[0]), min(iw / 2, xs[1])
                if x1 - x0 < 0.2:
                    continue
                y0, y1 = way * x0 + c, way * x1 + c
                length = math.hypot(x1 - x0, y1 - y0)
                put(prism([rounded(length, line, 0.03, 3)], 0.05, h - 0.09 + 0.006 * way), mat, at=((x0 + x1) / 2, (y0 + y1) / 2, 0), turn=way * math.pi / 4)

    return make


PURPLE, PINK, YELLOW, METAL = "#7a5be0", "#e0608f", "#efb526", "#c9a15a"


def metal(color):
    mat = plastic(color, 0)
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Metallic"].default_value = 1
    bsdf.inputs["Roughness"].default_value = 0.28
    return mat


def glow(color, strength):
    mat = plastic(color, 0)
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Emission Color"].default_value = linear(color)
    bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def supportless():
    """A shelf that reaches far out over nothing."""
    mat = plastic(BLUE)
    put(prism([rounded(3.0, 2.2, 0.35)], 0, 0.3), mat, at=(0, 0, 0), bevel=0.05)
    put(prism([rounded(0.7, 1.7, 0.2)], 0.2, 2.6), mat, at=(-0.95, 0, 0), bevel=0.04)
    put(prism([rounded(3.6, 2.2, 0.35)], 2.5, 2.85), mat, at=(0.3, 0, 0), bevel=0.05)


def wavy_walls():
    def r(a, h):
        return 1.35 + 0.075 * math.sin(20 * a + 2.2 * math.sin(h * 4 * math.pi))

    put(turned(r, 2.9, 170, 480, wall=0.16), plastic(PINK, 0.05))


def twisted_vase():
    def r(a, h):
        return (0.85 + 0.55 * h * h + 0.12 * math.sin(h * math.pi)) * (1 + 0.1 * math.cos(6 * (a + h * 2.1)))

    put(turned(r, 3.6, 160, 300, wall=0.05), plastic(PURPLE, 0.055))


def gentle_start():
    """The nozzle over the first layers."""
    put(prism([rounded(4.2, 2.8, 0.6)], 0, 0.24), plastic(GREEN, 0.12, 0.9), bevel=0.02)
    for i in range(12):
        long = 3.5 if i < 7 else 1.75
        put(prism([rounded(long, 0.17, 0.08, 4)], 0.24, 0.34), plastic(GREEN, 0), at=((long - 3.5) / 2, 1.05 - i * 0.19, 0), bevel=0.03)
        if i == 7:
            break
    brass = metal(METAL)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=64, radius1=0.09, radius2=0.42, depth=0.5)
    put(bm, brass, at=(0, -0.28, 0.61), bevel=0.01)
    put(prism([circle(0.52, 6)], 0.86, 1.25), brass, at=(0, -0.28, 0), bevel=0.03, smooth=False)
    put(prism([rounded(1.3, 1.1, 0.1)], 1.25, 2.15), plastic("#4a4d55", 0), at=(0, -0.28, 0), bevel=0.05)


def layer_on_screen():
    """The printer's screen with the layers done so far."""
    parts = [put(prism([rounded(4.0, 2.7, 0.35)], 0, 0.35), plastic("#3a3d45", 0), bevel=0.08)]
    parts.append(put(prism([rounded(3.5, 2.2, 0.18)], 0.352, 0.36), plastic("#101318", 0)))
    for i in range(7):
        lit = glow("#f0605c", 1.4) if i < 4 else plastic("#3b3035", 0)
        parts.append(put(prism([rounded(2.5, 0.15, 0.07, 5)], 0.36, 0.37), lit, at=(0, -0.72 + i * 0.24, 0)))
    for part in parts:
        x, y, _ = part.location
        tilt = math.radians(62)
        part.rotation_euler.x = tilt
        part.location = (x, y * math.cos(tilt), 1.35 + y * math.sin(tilt))
    put(prism([rounded(2.4, 1.5, 0.25)], 0, 0.18), plastic("#3a3d45", 0), at=(0, 0.15, 0), bevel=0.05)
    put(prism([rounded(1.0, 0.35, 0.1)], 0.1, 1.2), plastic("#3a3d45", 0), at=(0, 0.35, 0))


def open_off_files():
    """A shape made of flat faces, as those files describe them."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.55)
    bmesh.ops.translate(bm, vec=(0, 0, 1.38), verts=bm.verts)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(0, 0, -1), clear_outer=True)
    put(bm, plastic(YELLOW, 0.05, 0.35), smooth=False)


def print_price():
    """A price tag and some coins."""
    outline = [(-1.75, -0.85), (0.9, -0.85), (1.8, 0), (0.9, 0.85), (-1.75, 0.85)]
    tag = put(prism([outline, circle(0.2, 32, (1.05, 0))], 0, 0.22), plastic(GREEN, 0.055), bevel=0.05)
    line = [put(prism([rounded(w, 0.17, 0.08, 5)], 0.2, 0.28), plastic(CREAM, 0), bevel=0.02) for w in (1.7, 1.1)]
    for part, (x, y) in zip([tag, *line], ((0, 0), (-0.45, 0.22), (-0.75, -0.22))):
        lean = math.radians(68)
        part.rotation_euler = (lean, 0, 0)
        part.location = (x - 0.3, 0.7 + y * math.cos(lean), 0.82 + y * math.sin(lean))
    gold = metal("#e8b64a")
    for i in range(4):
        put(prism([circle(0.55)], i * 0.17, i * 0.17 + 0.155), gold, at=(1.05 + 0.05 * (i % 2), -0.85, 0), bevel=0.03)
    put(prism([circle(0.55)], 0, 0.155), gold, at=(-0.35, -1.1, 0), bevel=0.03)


def tall_parts():
    """A thin tower on a wide brim."""
    mat = plastic(ORANGE)
    put(prism([circle(1.75)], 0, 0.07), mat)
    for i in range(5):
        put(prism([circle(1.75 - i * 0.22), circle(1.62 - i * 0.22)], 0.07, 0.09), mat, bevel=0.008)
    put(prism([rounded(0.75, 0.75, 0.14)], 0.05, 3.9), mat, bevel=0.03)
    put(prism([rounded(1.15, 1.15, 0.2)], 3.55, 3.95), mat, bevel=0.05)


# --- studio -----------------------------------------------------------------


def light(at, size, power, color="#ffffff"):
    lamp = bpy.data.lights.new("Light", "AREA")
    lamp.size, lamp.energy, lamp.color = size, power, linear(color)[:3]
    obj = bpy.data.objects.new("Light", lamp)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector((0, 0, 1)) - Vector(at)).to_track_quat("-Z", "Y").to_euler()


def shoot(name, build, turn=-28, high=28, middle=1.2, far=15.5):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build()
    bpy.ops.mesh.primitive_plane_add(size=40)
    bpy.context.object.is_shadow_catcher = True
    light((-5, -4, 8), 4, 620)
    light((6, -3, 4), 5, 170, "#dfe9ff")
    light((2, 7, 6), 4, 420, "#fff3e4")
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("World")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.9, 0.93, 1, 1)
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.35
    cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    bpy.context.collection.objects.link(cam)
    cam.data.lens = 85
    a, b = math.radians(turn - 90), math.radians(high)
    target = Vector((0, 0, middle))
    cam.location = target + far * Vector((math.cos(a) * math.cos(b), math.sin(a) * math.cos(b), math.sin(b)))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    scene.render.engine = "CYCLES"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = SIZE
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "Standard"
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    png = out / f"{name}.png"
    scene.render.filepath = str(png)
    bpy.ops.render.render(write_still=True)
    Image.open(png).save(out / f"{name}.webp", quality=80, method=6)
    png.unlink()


PARTS = {
    "strong": (strong, dict(turn=38, high=22, middle=1.75, far=20)),
    "vase": (vase, dict(high=20, middle=1.85, far=20)),
    "smoothTop": (smooth_top, dict(high=34, middle=0.85, far=17)),
    "draft": (draft, dict(turn=-32, high=22, middle=1.6, far=20)),
    "fit": (fit, dict(turn=-24, high=30, middle=1.25, far=18.5)),
    "texture": (texture, dict(high=32, middle=1.2, far=16.5)),
}
for percent in (10, 20, 45):
    for color, code in (("blue", BLUE), ("orange", ORANGE), ("green", GREEN)):
        PARTS[f"inside-{percent}-{color}"] = (inside(percent, code), dict(turn=-30, high=42, middle=0.65, far=18))

PARTS |= {
    "plugin-supportless": (supportless, dict(turn=-28, high=16, middle=1.4, far=17.5)),
    "plugin-wavy-walls": (wavy_walls, dict(high=26, middle=1.4, far=17)),
    "plugin-twisted-vase": (twisted_vase, dict(high=24, middle=1.75, far=20)),
    "plugin-box-with-lid": (lambda: fit(BLUE, CREAM), dict(turn=-24, high=30, middle=1.25, far=18.5)),
    "plugin-gentle-start": (gentle_start, dict(turn=-26, high=26, middle=0.9, far=17)),
    "plugin-layer-on-screen": (layer_on_screen, dict(turn=-22, high=16, middle=1.3, far=17)),
    "plugin-open-off-files": (open_off_files, dict(high=20, middle=1.4, far=17)),
    "plugin-print-price": (print_price, dict(turn=-16, high=22, middle=0.85, far=15)),
    "plugin-tall-parts": (tall_parts, dict(high=22, middle=1.85, far=20)),
}
for name, (build, view) in PARTS.items():
    if name.startswith(args.only):
        shoot(name, build, **view)
