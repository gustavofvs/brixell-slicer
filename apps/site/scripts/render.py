"""Renders the site's photos and film (Blender Cycles) from the real tool paths of the printed Brix.

    pip install bpy pillow numpy
    python scripts/render.py family|film|cover --out /tmp/site [--scale 0.5] [--samples 128] [--frames 0:288:2]

Every line of plastic in these pictures is a line of the G-code in src/content/brix.print.gz.
Units: 1 = 10 mm. Z up.
"""

import argparse
import gzip
import json
import math
from pathlib import Path

import bpy  # first: it registers mathutils
import numpy as np
from mathutils import Vector

SITE = Path(__file__).resolve().parent.parent
GLB = SITE / "../desktop/src/assets/brand/brix.glb"

parser = argparse.ArgumentParser()
parser.add_argument("scene", choices=["family", "film", "cover"])
parser.add_argument("--out", required=True)
parser.add_argument("--scale", type=float, default=1.0)
parser.add_argument("--samples", type=int, default=128)
parser.add_argument("--frames", default="0:288")
args = parser.parse_args()

YELLOW, MINT, CORAL, SKY, BLUE, INK = "#ffb800", "#35cdb4", "#ff6444", "#4f97ff", "#1450e0", "#011627"


def linear(color):
    rgb = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return (*[c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb], 1)


def material(name, color, **inputs):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = linear(color)
    for key, value in inputs.items():
        bsdf.inputs[key.replace("_", " ")].default_value = value
    return mat


def pla(color):
    return material("PLA", color, Roughness=0.34, Coat_Weight=0.35, Coat_Roughness=0.2, Subsurface_Weight=0.12, Subsurface_Scale=0.05)


# --- the print ------------------------------------------------------------


def read_print():
    raw = gzip.decompress((SITE / "src/content/brix.print.gz").read_bytes())
    layers, moves = np.frombuffer(raw, "<u4", 2)
    origin = np.frombuffer(raw, "<f4", 3, 8)
    step = np.frombuffer(raw, "<f4", 3, 20)
    ends = np.frombuffer(raw, "<u4", layers, 32 + layers * 4)
    d = np.frombuffer(raw, "<u2", moves * 8, 32 + layers * 8).reshape(8, moves).astype(np.int64)
    # Undoes packSmall in src/lib/engine/paths.ts: a line starts where the last one ended.
    v = np.zeros_like(d)
    for c in (0, 1):
        v[c] = np.cumsum(d[c] + np.concatenate(([0], d[c + 2][:-1])))
        v[c + 2] = v[c] + d[c + 2]
    v[4:] = np.cumsum(d[4:], axis=1)
    v &= 0xFFFF
    x1, y1, x2, y2, z = (origin[a] + v[i] * step[a] for i, a in ((0, 0), (1, 1), (2, 0), (3, 1), (4, 2)))
    w, h, kind = v[5] / 1000, v[6] / 1000, v[7] & 255
    wall = kind == 0
    lo = np.array([x1[wall].min(), y1[wall].min()])
    hi = np.array([x1[wall].max(), y1[wall].max()])
    inside = (x1 > lo[0] - 1) & (x1 < hi[0] + 1) & (y1 > lo[1] - 1) & (y1 < hi[1] + 1) & (x2 > lo[0] - 1) & (x2 < hi[0] + 1)
    layer = np.searchsorted(ends, np.arange(moves), side="right")
    mid = (lo + hi) / 2
    beads = np.stack([x1 - mid[0], y1 - mid[1], x2 - mid[0], y2 - mid[1], z, w, h], 1)[inside] / 10
    return beads, kind[inside], layer[inside]


def bead_mesh(name, beads):
    """Each move becomes a flattened tube that reaches a little past its ends."""
    around = 10
    a = np.arange(around) / around * 2 * np.pi + np.pi / around
    a_start, b_end = beads[:, 0:2], beads[:, 2:4]
    along = b_end - a_start
    length = np.maximum(np.linalg.norm(along, axis=1, keepdims=True), 1e-6)
    along = along / length
    side = np.stack([-along[:, 1], along[:, 0]], 1)
    w, h = beads[:, 5:6], beads[:, 6:7]
    rings = []
    for end, sign in ((a_start, -1), (b_end, 1)):
        for reach, size in ((0.32, 0.62), (0.12, 1.0)) if sign < 0 else ((0.12, 1.0), (0.32, 0.62)):
            centre = end + along * w * reach * sign
            ring = np.zeros((len(beads), around, 3), "f4")
            ring[:, :, 0:2] = centre[:, None] + side[:, None] * (np.cos(a)[None, :, None] * w[:, None] * 0.52 * size)
            ring[:, :, 2] = beads[:, 4:5] + np.sin(a)[None] * h * 0.56 * size
            rings.append(ring)
    verts = np.stack(rings, 1).reshape(-1, 3)
    n = len(beads)
    base = (np.arange(n) * 4 * around)[:, None, None]
    r = np.arange(3)[None, :, None] * around
    i = np.arange(around)[None, None]
    j = (i + 1) % around
    quads = np.stack([base + r + i, base + r + j, base + r + around + j, base + r + around + i], -1).reshape(-1, 4)
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(verts))
    mesh.vertices.foreach_set("co", verts.ravel())
    mesh.loops.add(quads.size)
    mesh.loops.foreach_set("vertex_index", quads.ravel().astype("i4"))
    mesh.polygons.add(len(quads))
    mesh.polygons.foreach_set("loop_start", np.arange(0, quads.size, 4, dtype="i4"))
    mesh.update()
    mesh.shade_smooth()
    return mesh


def place(name, mesh, mat, at=(0, 0, 0), turn=0.0):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if not mesh.materials:
        mesh.materials.append(None)
    obj.material_slots[0].link = "OBJECT"
    obj.material_slots[0].material = mat
    obj.location, obj.rotation_euler.z = at, turn
    return obj


# --- things around it -----------------------------------------------------


def lathe(profile, mat, at=(0, 0, 0), sides=128, smooth=True):
    verts = [(r * math.cos(t), r * math.sin(t), z) for r, z in profile for t in (2 * math.pi * i / sides for i in range(sides))]
    faces = [(k * sides + i, k * sides + (i + 1) % sides, (k + 1) * sides + (i + 1) % sides, (k + 1) * sides + i) for k in range(len(profile) - 1) for i in range(sides)]
    mesh = bpy.data.meshes.new("Lathe")
    mesh.from_pydata(verts, [], faces)
    if smooth:
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=math.radians(40))
    return place("Lathe", mesh, mat, at)


def spool(color, at, tilt=(math.pi / 2, 0, 0), radius=6.0, width=4.4):
    """A roll of filament: every turn of the outside is really there."""
    root = bpy.data.objects.new("Spool", None)
    bpy.context.collection.objects.link(root)
    turns, r = 25, radius * 0.86
    t = (width - 0.5) / turns
    wound = []
    for k in range(turns):
        for q in range(7):
            a = q / 7 * math.pi
            wound.append((r + math.sin(a) * t * 0.5, 0.25 + k * t + (1 - math.cos(a)) * t / 2))
    dark = material("Spool", "#15171c", Roughness=0.42)
    parts = [lathe(wound, pla(color), sides=160)]
    for z in (0, width - 0.22):
        parts.append(lathe([(radius * 0.3, z), (radius - 0.06, z), (radius, z + 0.06), (radius, z + 0.16), (radius - 0.06, z + 0.22), (radius * 0.3, z + 0.22), (radius * 0.3, z)], dark))
    parts.append(lathe([(radius * 0.3, 0), (radius * 0.3, width)], dark))
    for p in parts:
        p.parent = root
    root.location, root.rotation_euler = at, tilt
    return root


def nozzle(mat, steel):
    root = bpy.data.objects.new("Nozzle", None)
    bpy.context.collection.objects.link(root)
    tip = [(0.0, 0.0), (0.022, 0.0), (0.05, 0.004), (0.06, 0.03), (0.33, 0.36), (0.35, 0.4), (0.35, 0.5), (0.3, 0.52), (0.3, 0.55)]
    parts = [lathe(tip, mat)]
    hexagon = lathe([(0.0, 0.55), (0.42, 0.55), (0.46, 0.6), (0.46, 0.9), (0.42, 0.95), (0.0, 0.95)], mat, sides=6, smooth=False)
    parts.append(hexagon)
    parts.append(lathe([(0.0, 0.95), (0.27, 0.95), (0.27, 1.25), (0.0, 1.25)], steel))
    block = bpy.data.meshes.new("Block")
    x, y, z0, z1 = 1.0, 0.7, 1.25, 2.4
    block.from_pydata([(sx * x, sy * y, z) for z in (z0, z1) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))], [], [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)])
    b = place("Block", block, steel)
    bevel = b.modifiers.new("Bevel", "BEVEL")
    bevel.width, bevel.segments = 0.08, 4
    parts.append(b)
    for p in parts:
        p.parent = root
    return root


def mascot(at, scale, yaw, arms=(0.96, 0.96), roll=0.0, eyes="Happy"):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(GLB))
    parts = {o.name.split(".")[0]: o for o in set(bpy.data.objects) - before}
    for name, part in parts.items():
        if name.startswith(("Eye", "Mouth")) and not name.startswith((f"Eye{eyes}", f"Mouth{eyes}")):
            bpy.data.objects.remove(part)
    root = parts["Brix"]
    root.rotation_mode = "XYZ"
    root.location, root.scale, root.rotation_euler = at, (scale,) * 3, (0, roll, yaw)
    for name, sign, angle in (("ArmL", 1, arms[0]), ("ArmR", -1, arms[1])):
        parts[name].rotation_mode = "XYZ"
        parts[name].rotation_euler = (0, sign * angle, 0)
    return root


def lamp(at, target, size, power, color="#ffffff"):
    light = bpy.data.lights.new("Lamp", "AREA")
    light.shape, light.size, light.size_y = "RECTANGLE", *size
    light.energy, light.color = power, linear(color)[:3]
    obj = bpy.data.objects.new("Lamp", light)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    return obj


def sweep(color, back=16, roughness=0.6):
    outline = [(-60, 0), (back, 0)] + [(back + 10 * math.sin(a * math.pi / 40), 10 - 10 * math.cos(a * math.pi / 40)) for a in range(1, 21)] + [(back + 10, 60)]
    mesh = bpy.data.meshes.new("Sweep")
    n = len(outline)
    mesh.from_pydata([(-90, y, z) for y, z in outline] + [(90, y, z) for y, z in outline], [], [(i, i + n, i + n + 1, i + 1) for i in range(n - 1)])
    mesh.shade_smooth()
    return place("Sweep", mesh, material("Sweep", color, Roughness=roughness))


def world(color, power):
    w = bpy.data.worlds.new("World")
    bpy.context.scene.world = w
    w.use_nodes = True
    node = w.node_tree.nodes["Background"]
    node.inputs[0].default_value, node.inputs[1].default_value = linear(color), power


def camera(at, target, lens, fstop=None, focus=None):
    cam = bpy.data.cameras.new("Camera")
    cam.lens = lens
    if fstop:
        cam.dof.use_dof = True
        # The camera thinks in metres; one unit here is a centimetre.
        cam.dof.aperture_fstop = fstop
        cam.dof.focus_distance = (Vector(focus or target) - Vector(at)).length
    obj = bpy.data.objects.new("Camera", cam)
    bpy.context.collection.objects.link(obj)
    obj.location = at
    obj.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = obj
    return obj


def shoot(path, size):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = True
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.max_bounces = 8
    scene.cycles.sample_clamp_indirect = 6
    scene.render.use_persistent_data = True
    scene.view_settings.view_transform = "Khronos PBR Neutral"
    scene.render.resolution_x, scene.render.resolution_y = (round(v * args.scale) for v in size)
    scene.render.filepath = str(Path(args.out) / path)
    bpy.ops.render.render(write_still=True)


bpy.ops.wm.read_factory_settings(use_empty=True)
Path(args.out).mkdir(parents=True, exist_ok=True)
beads, kinds, layers = read_print()

if args.scene == "family":
    # Four printed Brixes in front of the rolls they came from, one still growing.
    whole = bead_mesh("Brix", beads)
    visible = kinds != 3
    world("#dfe8f7", 0.55)
    sweep("#e8ecf3")
    for color, x, y, turn in ((MINT, -9.6, 0.4, 0.35), (CORAL, -3.0, -1.5, 0.1), (YELLOW, 3.8, -0.6, -0.2), (SKY, 10.4, 0.9, -0.42)):
        place("Brix", whole, pla(color), (x, y, 0), turn)
    spool(YELLOW, (-13.5, 12, 0), (0, 0, 0))
    spool(SKY, (-12.9, 11.8, 4.4), (0, 0, 0.6))
    spool(CORAL, (-0.4, 13, 0), (0, 0, 0))
    spool(MINT, (13.0, 11.5, 0), (0, 0, 0))
    spool(YELLOW, (13.4, 11.7, 4.4), (0, 0, 0.3))
    mascot((-0.2, 11.5, 6.6), 2.1, math.radians(-6), (0.35, 1.05), roll=-0.05)
    lamp((-22, -18, 26), (0, 0, 2), (14, 10), 17000, "#fff6ea")
    lamp((24, -10, 12), (0, 0, 2), (6, 16), 7000, "#dfe9ff")
    lamp((4, 14, 24), (0, 2, 2), (20, 5), 9000)
    camera((1.0, -46, 11.5), (0.6, 0, 4.0), 58, 0.14, (0, 0, 3))
    shoot("family.png", (2400, 1200))

if args.scene == "cover":
    world("#fff6dc", 0.7)
    sweep("#ffd21c", roughness=0.8)
    place("Brix", bead_mesh("Brix", beads), pla(CORAL), (8.4, -1.2, 0), -0.25)
    mascot((15.2, 1.5, 3.3), 3.1, math.radians(-24), (0.3, 1.0), roll=-0.05)
    lamp((-14, -18, 26), (10, 0, 2), (14, 10), 17000, "#fff3e2")
    lamp((30, -10, 12), (10, 0, 2), (6, 16), 6000, "#dfe9ff")
    camera((5.6, -44, 9), (5.6, 0, 4.6), 52)
    shoot("cover.png", (2400, 1260))

if args.scene == "film":
    # The nozzle goes once around the outer wall of the 118th layer, about as slowly as a careful
    # printer does, and ends where it began: the film loops.
    LAYER, FRAMES = 118, 288
    place("Below", bead_mesh("Below", beads[(layers < LAYER) & ((layers > LAYER - 9) | (kinds == 0))]), pla(CORAL))
    now, kind = beads[layers == LAYER], kinds[layers == LAYER]
    edges = np.flatnonzero(np.diff(np.concatenate(([0], (kind == 0).astype(int), [0]))))
    start, end = max(zip(edges[::2], edges[1::2]), key=lambda run: run[1] - run[0])
    if start:
        place("Before", bead_mesh("Before", now[:start]), pla(CORAL))
    now = now[start:end]
    length = np.hypot(now[:, 2] - now[:, 0], now[:, 3] - now[:, 1])
    reached = np.cumsum(length)
    print("wall", reached[-1] * 10, "mm")
    world("#0a1a33", 0.5)
    sweep("#0b1626", back=60, roughness=0.5)
    brass, steel = material("Brass", "#d99a2b", Metallic=1.0, Roughness=0.24), material("Steel", "#c3c8d0", Metallic=1.0, Roughness=0.32)
    head = nozzle(brass, steel)
    hot = material("Hot", "#ff7a3c", Emission_Color=linear("#ff6a1f"), Emission_Strength=1.6)
    top = float(now[0, 4])
    lamp((-9, -8, 13), (0, 0, top), (5, 4), 5200, "#fff0de")
    lamp((9, 6, 8), (0, 0, top), (2, 8), 4200, "#7fb0ff")
    lamp((0, 12, 6), (0, 0, top), (10, 1.5), 2600, "#ff9d6b")

    def spot(goal):
        i = min(int(np.searchsorted(reached, goal)), len(now) - 1)
        part = 1 - (reached[i] - goal) / max(length[i], 1e-6)
        return i, now[i, :2] + (now[i, 2:4] - now[i, :2]) * part

    # The camera follows a very calm version of the way: each point is the mean of two seconds around it.
    way = np.array([spot(reached[-1] * f / FRAMES)[1] for f in range(FRAMES)])
    calm = np.array([way[(np.arange(f - 40, f + 41)) % FRAMES].mean(0) for f in range(FRAMES)])
    cam = camera((0, -1, 1), (0, 0, 0), 60, 0.075)
    fresh = []
    for frame in range(*(int(v) for v in args.frames.split(":"))):
        f = frame / FRAMES
        for obj in fresh:
            mesh = obj.data
            bpy.data.objects.remove(obj)
            bpy.data.meshes.remove(mesh)
        goal = reached[-1] * max(f, 0.001)
        i, (x, y) = spot(goal)
        cut = now[i].copy()
        cut[2:4] = x, y
        warm = int(np.searchsorted(reached, goal - 0.3))
        fresh = [place("Hot", bead_mesh("Hot", np.vstack([now[warm:i], cut[None]])), hot)]
        if warm:
            fresh.append(place("Done", bead_mesh("Done", now[:warm]), pla(CORAL)))
        head.location = (x, y, top + float(now[i, 6]) * 0.5)
        around = -0.42 + 0.2 * math.sin(f * 2 * math.pi)
        aim = Vector((*(calm[frame] * 0.45), top - 0.35))
        cam.location = aim + Vector((math.sin(around) * 9.4, -math.cos(around) * 9.4, 4.2 + 0.4 * math.cos(f * 2 * math.pi)))
        cam.rotation_euler = (aim - cam.location).to_track_quat("-Z", "Y").to_euler()
        cam.data.dof.focus_distance = (Vector((x, y, top)) - cam.location).length
        shoot(f"film/{frame:04d}.png", (1152, 648))
