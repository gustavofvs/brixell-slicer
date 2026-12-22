"""Builds the 3D model of Brix, the app's mascot, and exports it as GLB.

    pip install bpy        # Blender as a Python module, needs Python 3.13
    python scripts/build-brix-model.py

Every part the app animates (shell, arms, nozzle, each eye and mouth shape) is its own
named node; apps/desktop/src/features/slicer/brixStage.ts looks them up by
name, so rename them in both places. Units are arbitrary: the body is 2 wide.
Blender is Z up with the front at -Y; the GLB comes out Y up, front at +Z.
"""

import math
import re
import sys
import tempfile
from pathlib import Path

import bpy  # first: it registers bmesh and mathutils
import bmesh
import numpy as np
from mathutils import Matrix, Vector

BRAND = Path(__file__).resolve().parent.parent / "apps/desktop/src/assets/brand"
OUT = BRAND / "brix.glb"
CHAMFER = 0.27

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, color, roughness, metallic=0.0, emission=0.0, alpha=1.0, fade=False):
    """`color` is sRGB hex; glTF stores linear. `fade` takes the alpha from the vertices."""
    rgb = [int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*linear, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.surface_render_method = "BLENDED"
    if fade:
        vertex = mat.node_tree.nodes.new("ShaderNodeVertexColor")
        vertex.layer_name = "Color"
        mat.node_tree.links.new(vertex.outputs["Alpha"], bsdf.inputs["Alpha"])
        # The exporter only keeps the alpha when the colour is wired as well.
        mix = mat.node_tree.nodes.new("ShaderNodeMix")
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs["Factor"].default_value = 1
        mix.inputs["B"].default_value = (*linear, 1)
        mat.node_tree.links.new(vertex.outputs["Color"], mix.inputs["A"])
        mat.node_tree.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        mat.surface_render_method = "BLENDED"
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*linear, 1)
        bsdf.inputs["Emission Strength"].default_value = emission
    return mat


WHITE = material("BrixWhite", "#f6f5f2", 0.34)
BLUE = material("BrixBlue", "#1f56dc", 0.36)
GROOVE = material("BrixGroove", "#143a9c", 0.6)
TRIM = material("BrixTrim", "#b9c6e2", 0.3)
GLASS = material("BrixGlass", "#060d1c", 0.08)
BRASS = material("BrixBrass", "#e3b25a", 0.24, metallic=0.8)
FILAMENT = material("BrixFilament", "#35cdb8", 0.32)
GLOSS = material("BrixGloss", "#dfe9ff", 0.2, alpha=0.13)
GLOW = material("BrixGlow", "#5eead4", 0.5, emission=1.0)
SPARK = material("BrixSpark", "#ffffff", 0.5, emission=1.0)
HALO = material("BrixHalo", "#2fd6c0", 1.0, emission=1.0, fade=True)
BLUSH = material("BrixBlush", "#ff7fa3", 1.0, emission=0.9, fade=True)


def add(name, bm, mat):
    mesh = bpy.data.meshes.new(name)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    if mat:
        mesh.materials.append(mat)
    return obj


def apply(obj, modifier):
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=modifier.name)


def boolean(obj, tool, operation):
    mod = obj.modifiers.new("bool", "BOOLEAN")
    mod.object, mod.operation, mod.solver = tool, operation, "EXACT"
    apply(obj, mod)
    bpy.data.objects.remove(tool)


def soften(obj, width, segments=2, angle=20):
    """Rounds the hard edges and lets the flat faces keep flat shading."""
    mod = obj.modifiers.new("bevel", "BEVEL")
    mod.width, mod.segments, mod.limit_method = width, segments, "ANGLE"
    mod.angle_limit = math.radians(angle)
    mod.harden_normals = True
    for poly in obj.data.polygons:
        poly.use_smooth = True
    apply(obj, mod)


def flatten(obj):
    """Points the normals of the big faces straight out; the cuts leave them smeared."""
    if "custom_normal" in obj.data.attributes:
        obj.data.attributes.remove(obj.data.attributes["custom_normal"])
    mod = obj.modifiers.new("weighted", "WEIGHTED_NORMAL")
    mod.mode, mod.weight = "FACE_AREA", 100
    apply(obj, mod)


def chamfered_box(half, chamfer):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2 * half)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=chamfer, segments=1, affect="EDGES", profile=0.5)
    return bm


def box(x0, x1, y0, y1, z0, z1):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=(x1 - x0, y1 - y0, z1 - z0), verts=bm.verts)
    bmesh.ops.translate(bm, vec=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), verts=bm.verts)
    return bm


def base_volume(mat):
    """Everything below the seam: low in the middle of each side, high at the corners."""
    low, high, inner, slope = -0.51, -0.34, 0.44, 0.13
    lines = [-2, -inner, slope - inner, inner - slope, inner, 2]
    n = len(lines)
    bm = bmesh.new()
    top = [[bm.verts.new((x, y, high if min(abs(x), abs(y)) >= inner else low)) for y in lines] for x in lines]
    bottom = [[bm.verts.new((x, y, -2)) for y in lines] for x in lines]
    for i in range(n - 1):
        for j in range(n - 1):
            for grid in (top, bottom):
                bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
    for k in range(n - 1):
        for (a, b) in (((k, 0), (k + 1, 0)), ((k, n - 1), (k + 1, n - 1)), ((0, k), (0, k + 1)), ((n - 1, k), (n - 1, k + 1))):
            bm.faces.new((top[a[0]][a[1]], top[b[0]][b[1]], bottom[b[0]][b[1]], bottom[a[0]][a[1]]))
    return add("volume", bm, mat)


def rounded_rect(half_w, half_h, radius, steps):
    points = []
    for cx, cz, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(steps + 1):
            a = math.radians(start + 90 * i / steps)
            points.append((cx * (half_w - radius) + radius * math.cos(a), cz * (half_h - radius) + radius * math.sin(a)))
    return points


def prism(outline, y0, y1):
    bm = bmesh.new()
    front = [bm.verts.new((x, y0, z)) for x, z in outline]
    back = [bm.verts.new((x, y1, z)) for x, z in outline]
    bm.faces.new(front)
    bm.faces.new(back)
    for i in range(len(outline)):
        j = (i + 1) % len(outline)
        bm.faces.new((front[i], front[j], back[j], back[i]))
    return bm


def lathe(profile, segments):
    """Spins (radius, z) points around Z."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r < 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / segments), r * math.sin(2 * math.pi * i / segments), z)) for i in range(segments)])
    for a, b in zip(rings, rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            face = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            bm.faces.new(list(dict.fromkeys(face)))
    for ring in (rings[0], rings[-1]):
        if len(ring) > 1:
            bm.faces.new(ring)
    return bm


def smooth(obj):
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj


def join(name, *objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = name
    return objs[0]


def torus(radius, tube, segments=36, sides=10, squash=1.0):
    ring = [(radius + tube * math.cos(2 * math.pi * k / sides), squash * tube * math.sin(2 * math.pi * k / sides)) for k in range(sides)]
    bm = bmesh.new()
    loops = [[bm.verts.new((r * math.cos(2 * math.pi * i / segments), r * math.sin(2 * math.pi * i / segments), z)) for r, z in ring] for i in range(segments)]
    for i in range(segments):
        a, b = loops[i], loops[(i + 1) % segments]
        for k in range(sides):
            m = (k + 1) % sides
            bm.faces.new((a[k], b[k], b[m], a[m]))
    return bm


def place(bm, at, axis="Z", sign=1):
    """Moves a part built around Z to `at`, turned so that its +Z points along `axis`."""
    turn = {"Z": Matrix.Identity(4), "X": Matrix.Rotation(sign * math.pi / 2, 4, "Y"), "Y": Matrix.Rotation(-sign * math.pi / 2, 4, "X")}[axis]
    bmesh.ops.transform(bm, matrix=Matrix.Translation(at) @ turn, verts=bm.verts)
    return bm


def pipe(points, radius, sides=10):
    """A tube along 3D points."""
    bm = bmesh.new()
    pts = [Vector(p) for p in points]
    rings = []
    side = Vector((1, 0, 0))
    for i, p in enumerate(pts):
        tangent = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side = (side - tangent * side.dot(tangent)).normalized()
        up = tangent.cross(side)
        rings.append([bm.verts.new(p + radius * (side * math.cos(2 * math.pi * k / sides) + up * math.sin(2 * math.pi * k / sides))) for k in range(sides)])
    for a, b in zip(rings, rings[1:]):
        for k in range(sides):
            m = (k + 1) % sides
            bm.faces.new((a[k], a[m], b[m], b[k]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])
    return bm


def brand_mark(steps=2):
    """The pieces of the Brixell logo as outlines, about 1 tall around the origin."""
    pieces = []
    for path in re.findall(r' d="([^"]+)"', (BRAND / "brixell-mark.svg").read_text()):
        points = []
        for command, numbers in re.findall(r"([MLQ])([^MLQZ]*)", path):
            n = [float(v) for v in re.findall(r"-?[\d.]+", numbers)]
            if command != "Q":
                points.append((n[0], n[1]))
                continue
            (x0, y0), (x1, y1, x2, y2) = points[-1], n
            for i in range(1, steps + 1):
                t = i / steps
                points.append(((1 - t) ** 2 * x0 + 2 * t * (1 - t) * x1 + t * t * x2, (1 - t) ** 2 * y0 + 2 * t * (1 - t) * y1 + t * t * y2))
        outline = [((x - 256) / 450, (256 - y) / 450) for x, y in points]
        pieces.append([p for i, p in enumerate(outline) if math.dist(p, outline[i - 1]) > 1e-3])
    return pieces


def halo(outlines, spread, mat, y=0.0, peak=1.0, steps=5):
    """A soft light, strongest in the middle and gone at the edge. `outlines` are (x, z, rx, rz) blobs."""
    bm = bmesh.new()
    color = bm.loops.layers.color.new("Color")
    for cx, cz, rx, rz in outlines:
        rings = [[bm.verts.new((cx + (rx + spread) * k / steps * math.cos(2 * math.pi * i / 24), y, cz + (rz + spread) * k / steps * math.sin(2 * math.pi * i / 24))) for i in range(24)] for k in range(1, steps + 1)]
        middle = bm.verts.new((cx, y, cz))
        strength = {v: peak * 0.5 * (1 + math.cos(math.pi * (k + 1) / steps)) for k, ring in enumerate(rings) for v in ring}
        strength[middle] = peak
        for i in range(24):
            j = (i + 1) % 24
            faces = [bm.faces.new((middle, rings[0][i], rings[0][j]))]
            faces += [bm.faces.new((a[i], b[i], b[j], a[j])) for a, b in zip(rings, rings[1:])]
            for face in faces:
                for loop in face.loops:
                    loop[color] = (1, 1, 1, strength[loop.vert])
    obj = add("halo", bm, mat)
    # Towards the viewer, like the rest of the face.
    if sum(p.normal.y for p in obj.data.polygons) > 0:
        obj.data.flip_normals()
    return obj


# --- Body: one chamfered cube cut in two along the stepped seam ---------------
VISOR_Z, VISOR_W, VISOR_H, VISOR_R = 0.16, 0.7, 0.5, 0.3
ROUND = 0.15

# The outside is rounded before the cuts, whose small corners would limit it.
shell = add("Shell", chamfered_box(1, CHAMFER), WHITE)
soften(shell, ROUND, 6)
boolean(shell, base_volume(WHITE), "DIFFERENCE")
opening = add("opening", prism([(x, z + VISOR_Z) for x, z in rounded_rect(VISOR_W, VISOR_H, VISOR_R, 8)], -1.2, -0.9), WHITE)
boolean(shell, opening, "DIFFERENCE")
for side in (-1, 1):
    hole = lathe([(0.19, -0.1), (0.19, 0.3)], 32)
    bmesh.ops.transform(hole, matrix=Matrix.Translation((side * 1.0, 0, 0.02)) @ Matrix.Rotation(side * math.pi / 2, 4, "Y"), verts=hole.verts)
    boolean(shell, add("hole", hole, WHITE), "DIFFERENCE")
soften(shell, 0.014, 2, 35)
flatten(shell)

base = add("Base", chamfered_box(1, CHAMFER), BLUE)
soften(base, ROUND, 6)
boolean(base, base_volume(BLUE), "INTERSECT")
soften(base, 0.014, 2, 35)
flatten(base)
# Printed layer lines all the way around.
for z in (-0.72, -0.78, -0.84):
    ring = add("ring", box(-2, 2, -2, 2, z - 0.014, z + 0.014), GROOVE)
    core = add("core", chamfered_box(0.98, CHAMFER - 0.008), GROOVE)
    soften(core, ROUND, 6)
    boolean(ring, core, "DIFFERENCE")
    boolean(base, ring, "DIFFERENCE")

# Shoulders: a brass washer around a blue socket with a light in it.
ports = []
for side in (-1, 1):
    at = (side * 0.985, 0, 0.02)
    ports.append(smooth(add("port", place(torus(0.2, 0.034), at, "X", side), TRIM)))
    # A closed dish, so that its normals have an outside to point to.
    dish = add("port", place(lathe([(0.0, -0.05), (0.19, -0.05), (0.19, 0.02), (0.13, 0.02), (0.12, 0.0), (0.0, 0.0)], 32), (side * 0.965, 0, 0.02), "X", side), BLUE)
    soften(dish, 0.006, 2, 30)
    ports.append(dish)
    ports.append(smooth(add("port", place(torus(0.075, 0.018, 24, 8), (side * 0.967, 0, 0.02), "X", side), GLOW)))
ports = join("Ports", *ports)

# Hex screws on the cheeks of the body, front and back.
screws = []
for side in (-1, 1):
    for y in (-0.52, 0.52):
        for z in (0.56, -0.24):
            screw = add("screw", lathe([(0.0, 0.004), (0.02, 0.004), (0.022, 0.02), (0.042, 0.022), (0.05, 0.012), (0.05, -0.02)], 12), BRASS)
            screw.data.transform(Matrix.Translation((side * 0.998, y, z)) @ Matrix.Rotation(side * math.pi / 2, 4, "Y"))
            screws.append(smooth(screw))
screws = join("Screws", *screws)


def badge(name, size, at, sign, mat, depth=0.012):
    """The logo as a raised plate; `sign` -1 reads right from behind."""
    parts = []
    for outline in brand_mark():
        parts.append(add("mark", prism([(sign * x * size + at[0], z * size + at[2]) for x, z in outline], at[1], at[1] + depth), mat))
    return join(name, *parts)


# --- Backpack: a spool of filament that feeds the nozzle -----------------------
SPOOL = Vector((0, 1.19, 0.2))
flange = [(0.13, 0.0), (0.52, 0.0), (0.545, 0.012), (0.545, 0.038), (0.52, 0.05), (0.13, 0.05)]
spool = []
for y, mat in ((-0.17, TRIM), (0.12, TRIM)):
    disc = add("flange", place(lathe(flange, 48), SPOOL + Vector((0, y, 0)), "Y"), mat)
    if y > 0:
        # Windows that show how much filament is left.
        for k in range(6):
            a = math.pi * k / 3
            window = place(lathe([(0.058, -0.1), (0.058, 0.1)], 16), SPOOL + Vector((0.355 * math.cos(a), y + 0.02, 0.355 * math.sin(a))), "Y")
            boolean(disc, add("window", window, mat), "DIFFERENCE")
    soften(disc, 0.006, 1, 30)
    spool.append(disc)
winding = []
for k in range(6):
    winding += [(0.4, -0.12 + 0.04 * k), (0.42, -0.108 + 0.04 * k), (0.425, -0.1 + 0.04 * k), (0.42, -0.092 + 0.04 * k)]
spool.append(smooth(add("winding", place(lathe(winding + [(0.4, 0.12)], 48), SPOOL, "Y"), FILAMENT)))
hub = add("hub", place(lathe([(0.0, 0.0), (0.25, 0.0), (0.27, 0.02), (0.27, 0.06), (0.25, 0.075), (0.0, 0.075)], 40), SPOOL + Vector((0, 0.13, 0)), "Y"), BLUE)
soften(hub, 0.006, 2, 30)
spool.append(hub)
spool.append(badge("mark", 0.36, SPOOL + Vector((0, 0.195, 0)), -1, WHITE))
reel = join("Reel", *spool)
# Turns around its own axle.
reel.data.transform(Matrix.Translation(-SPOOL))
reel.location = SPOOL
mount = add("mount", place(lathe([(0.2, 0.0), (0.2, 0.08)], 32), (SPOOL.x, 0.97, SPOOL.z), "Y"), TRIM)
feed = [smooth(mount)]
# The filament leaves the top of the winding and goes in behind the nozzle.
strand = []
for i in range(17):
    t = i / 16
    a, b, c, d = Vector((0, 1.19, 0.61)), Vector((0, 1.16, 1.32)), Vector((0, 0.62, 1.42)), Vector((0, 0.56, 0.98))
    strand.append((1 - t) ** 3 * a + 3 * t * (1 - t) ** 2 * b + 3 * t * t * (1 - t) * c + t**3 * d)
feed.append(smooth(add("strand", pipe(strand, 0.02, 8), FILAMENT)))
guide = add("guide", place(lathe([(0.075, 0.0), (0.075, 0.03), (0.045, 0.045), (0.045, 0.1), (0.028, 0.108)], 24), (0, 0.56, 0.985)), BRASS)
soften(guide, 0.005, 2, 30)
feed.append(guide)
feed = join("Feed", *feed)


# --- Face: a slightly domed glass with the eyes floating on it -----------------
def dome(x, z):
    """Depth of the glass at a point of the face."""
    r = min(1.0, (abs(x) / VISOR_W) ** 2.6 + (abs(z) / VISOR_H) ** 2.6)
    return -0.965 - 0.055 * math.sqrt(max(0.0, 1 - r * r))


bm = bmesh.new()
rings = []
for scale in (0.985, 0.96, 0.9, 0.78, 0.6, 0.35):
    ring = [(x * scale, z * scale) for x, z in rounded_rect(VISOR_W, VISOR_H, VISOR_R, 8)]
    rings.append([bm.verts.new((x, dome(x, z), z + VISOR_Z)) for x, z in ring])
for a, b in zip(rings, rings[1:]):
    for i in range(len(a)):
        j = (i + 1) % len(a)
        bm.faces.new((a[i], a[j], b[j], b[i]))
centre = bm.verts.new((0, dome(0, 0), VISOR_Z))
for i in range(len(rings[-1])):
    bm.faces.new((rings[-1][i], rings[-1][(i + 1) % len(rings[-1])], centre))
visor = smooth(add("Visor", bm, GLASS))
if sum(p.normal.y for p in visor.data.polygons) > 0:
    visor.data.flip_normals()

# The reflection of a window on the top left of the glass.
bm = bmesh.new()
columns = []
for i in range(17):
    x = -0.9 * VISOR_W + 1.25 * VISOR_W * i / 16
    corner = max(0.0, abs(x) - (0.9 * VISOR_W - 0.2)) / 0.2
    upper = 0.86 * VISOR_H - 0.2 * (1 - math.sqrt(max(0.0, 1 - corner**2)))
    lower = -0.02 + (0.86 * VISOR_H + 0.02) * (i / 16) ** 0.55
    lower = min(lower, upper)
    columns.append([bm.verts.new((x, dome(x, z) - 0.006, z + VISOR_Z)) for z in (lower + (upper - lower) * k / 4 for k in range(5))])
for a, b in zip(columns, columns[1:]):
    for k in range(4):
        bm.faces.new((a[k], b[k], b[k + 1], a[k + 1]))
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
gloss = smooth(add("Gloss", bm, GLOSS))
if sum(p.normal.y for p in gloss.data.polygons) > 0:
    gloss.data.flip_normals()

# A soft frame around the screen, and a thin light where glass and frame meet.
def frame(name, profile, mat, steps=10):
    """Sweeps (outset, y) points around the opening of the face."""
    bm = bmesh.new()
    loops = [[bm.verts.new((x, y, z + VISOR_Z)) for x, z in rounded_rect(VISOR_W + out, VISOR_H + out, VISOR_R + out, steps)] for out, y in profile]
    for a, b in zip(loops, loops[1:]):
        for i in range(len(a)):
            j = (i + 1) % len(a)
            bm.faces.new((a[i], a[j], b[j], b[i]))
    obj = smooth(add(name, bm, mat))
    return obj


bezel = frame("bezel", [(0.062, -0.985), (0.06, -1.012), (0.048, -1.03), (0.03, -1.036), (0.012, -1.03), (0.0, -1.012), (-0.004, -0.95)], BLUE)
seal = frame("seal", [(0.0, -0.99), (-0.004, -1.0), (-0.012, -1.0), (-0.018, -0.98)], GROOVE)
bezel = join("Bezel", bezel, seal)

EYE_X, EYE_Z = 0.3, 0.19


def stroke(points, width=0.036, sides=8, steps=4):
    """A flat neon tube along (x, z) points, with round ends."""
    bm = bmesh.new()
    pts = [Vector((x, 0, z)) for x, z in points]
    rings = []

    def ring(centre, tangent, radius):
        normal = Vector((-tangent.z, 0, tangent.x))
        rings.append([bm.verts.new(centre + normal * radius * math.cos(2 * math.pi * k / sides) + Vector((0, 0.45 * radius * math.sin(2 * math.pi * k / sides), 0))) for k in range(sides)])

    tangents = [(pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized() for i in range(len(pts))]
    for i in range(1, steps):
        a = math.pi / 2 * i / steps
        ring(pts[0] - tangents[0] * width * math.cos(a), tangents[0], width * math.sin(a))
    for p, t in zip(pts, tangents):
        ring(p, t, width)
    for i in range(steps - 1, 0, -1):
        a = math.pi / 2 * i / steps
        ring(pts[-1] + tangents[-1] * width * math.cos(a), tangents[-1], width * math.sin(a))
    for a, b in zip(rings, rings[1:]):
        for i in range(sides):
            j = (i + 1) % sides
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])
    return bm


def arc(rx, rz, start, end, dz, n=14):
    return [(rx * math.cos(math.radians(start + (end - start) * i / n)), dz + rz * math.sin(math.radians(start + (end - start) * i / n))) for i in range(n + 1)]


def spark(x, z, r):
    """A highlight that makes the eye look wet."""
    bm = bmesh.new()
    bm.faces.new([bm.verts.new((x + r * math.cos(2 * math.pi * i / 16), -0.05, z + r * math.sin(2 * math.pi * i / 16))) for i in range(16)])
    obj = add("spark", bm, SPARK)
    if obj.data.polygons[0].normal.y > 0:
        obj.data.flip_normals()
    return obj


EYES = {
    "Happy": ([arc(0.145, 0.145, 176, 4, -0.06)], 0.043, (0, 0.02, 0.17, 0.13)),
    "Open": ([[(0, -0.055), (0, 0.055)]], 0.105, (0, 0, 0.13, 0.18)),
    "Sleep": ([arc(0.13, 0.065, 185, 355, 0.0)], 0.043, (0, -0.03, 0.15, 0.07)),
    "Cross": ([[(-0.085, -0.085), (0.085, 0.085)], [(-0.085, 0.085), (0.085, -0.085)]], 0.045, (0, 0, 0.12, 0.12)),
}
eyes = []
for label, (strokes, width, blob) in EYES.items():
    for side, suffix in ((-1, "R"), (1, "L")):
        parts = [smooth(add("eye", stroke(s, width, 10), GLOW)) for s in strokes]
        parts.append(halo([blob], 0.11, HALO, 0.004, 0.42))
        if label == "Open":
            parts += [spark(-0.03, 0.075, 0.034), spark(0.034, 0.012, 0.016)]
        eye = join(f"Eye{label}{suffix}", *parts)
        eye.location = (side * EYE_X, dome(EYE_X, EYE_Z - VISOR_Z) - 0.02, EYE_Z)
        eyes.append(eye)

# One mouth for each eye shape. Happy and asleep, he blushes.
MOUTH_Z = -0.075
MOUTHS = {
    "Happy": [arc(0.085, 0.075, 190, 350, 0.02)],
    "Open": [arc(0.05, 0.03, 195, 345, 0.0)],
    "Sleep": [arc(0.038, 0.034, 0, 360, 0.0, 12)],
    "Cross": [[(-0.09, -0.012), (-0.045, 0.018), (0, -0.012), (0.045, 0.018), (0.09, -0.012)]],
}
mouths = []
for label, strokes in MOUTHS.items():
    parts = [smooth(add("mouth", stroke(s, 0.024 if label != "Sleep" else 0.018), GLOW)) for s in strokes]
    if label in ("Happy", "Sleep"):
        parts.append(halo([(-0.45, 0.02, 0.05, 0.02), (0.45, 0.02, 0.05, 0.02)], 0.065, BLUSH, 0.0, 0.8))
    mouth = join(f"Mouth{label}", *parts)
    mouth.location = (0, dome(0, MOUTH_Z - VISOR_Z) - 0.012, MOUTH_Z)
    mouths.append(mouth)

# --- Nozzle on the head, a brass one pointing up, with a drop of filament ------
collar = add("collar", lathe([(0.115, 0.0), (0.115, 0.07)], 28), BRASS)
soften(collar, 0.012, 2, 40)
hexa = add("hexa", lathe([(0.15, 0.06), (0.175, 0.085), (0.175, 0.2), (0.155, 0.225)], 6), BRASS)
soften(hexa, 0.014, 3, 15)
cone = add("cone", lathe([(0.12, 0.21), (0.12, 0.245), (0.145, 0.25), (0.14, 0.27), (0.058, 0.4), (0.05, 0.43), (0.03, 0.435), (0.018, 0.42)], 32), BRASS)
soften(cone, 0.006, 2, 30)
nozzle = join("Nozzle", collar, hexa, cone)
nozzle.location = (0, 0, 0.995)
# The heater block's cooling fins, as a round cap the nozzle sits on.
cap = smooth(add("Cap", lathe([(0.3, -0.03), (0.3, 0.012), (0.285, 0.028), (0.235, 0.03), (0.225, 0.02), (0.225, 0.012), (0.2, 0.012), (0.2, 0.036), (0.19, 0.045), (0.0, 0.045)], 40), BLUE))
cap.location = (0, 0, 0.995)
drop = smooth(add("Filament", lathe([(0, 0), (0.026, 0.012), (0.042, 0.04), (0.044, 0.062), (0.034, 0.095), (0.017, 0.13), (0, 0.17)], 16), GLOW))
drop.location = (0, 0, 1.44)

# --- Arms: floating capsules, origin at the shoulder, hand along +Z ------------
RADIUS, LENGTH = 0.17, 0.62


def capsule(radius, z0, z1, steps=8):
    """Capsule between z0 and z1 of the arm, closed or open at the cut."""
    out = []
    for i in range(steps + 1):
        a = -math.pi / 2 + math.pi / 2 * i / steps
        out.append((radius * math.cos(a), RADIUS + RADIUS * math.sin(a)))
    for i in range(steps + 1):
        a = math.pi / 2 * i / steps
        out.append((radius * math.cos(a), LENGTH - RADIUS + RADIUS * math.sin(a)))
    return [(max(r, 0.0), z) for r, z in out if z0 <= z <= z1]


arms = []
for side, name in ((-1, "ArmR"), (1, "ArmL")):
    sleeve = [(max(r, 0.0) * 0.9, z) for r, z in capsule(RADIUS, 0, 0.31)] + [(0.158, 0.33), (0.15, 0.345), (0.0, 0.345)]
    parts = [smooth(add("limb", lathe(sleeve, 32), WHITE))]
    parts.append(smooth(add("cuff", place(torus(0.146, 0.03, 32, 10), (0, 0, 0.345)), BLUE)))
    parts.append(smooth(add("band", lathe([(0.15, 0.2), (0.1575, 0.204), (0.1575, 0.226), (0.15, 0.23)], 32), GLOW)))
    # A mitten: a round palm and a thumb on the inside.
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=14, radius=1)
    bmesh.ops.transform(bm, matrix=Matrix.Translation((0, 0, 0.5)) @ Matrix.Diagonal((0.19, 0.165, 0.185, 1)), verts=bm.verts)
    parts.append(smooth(add("palm", bm, WHITE)))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=10, radius=1)
    turn = Matrix.Rotation(-side * math.radians(40), 4, "Y")
    bmesh.ops.transform(bm, matrix=Matrix.Translation((-side * 0.15, -0.03, 0.5)) @ turn @ Matrix.Diagonal((0.074, 0.074, 0.12, 1)), verts=bm.verts)
    parts.append(smooth(add("thumb", bm, WHITE)))
    arm = join(name, *parts)
    arm.location = (side * 1.36, -0.12, 0.0)
    arm.rotation_euler = (0, side * math.radians(55), 0)
    arms.append(arm)


# --- Soft shadows painted on the plastic ----------------------------------------
def paint_shadows(obj, mat, color, size):
    """Bakes the light that corners and seams lose into the part's own colour."""
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.01)
    bpy.ops.object.mode_set(mode="OBJECT")
    image = bpy.data.images.new(obj.name, size, size)
    image.colorspace_settings.name = "Non-Color"
    targets = []
    for slot in obj.data.materials:
        node = slot.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        slot.node_tree.nodes.active = node
        targets.append((slot, node))
    bpy.ops.object.bake(type="AO", margin=8)
    for slot, node in targets:
        slot.node_tree.nodes.remove(node)
    light = np.array(image.pixels[:]).reshape(size, size, 4)[..., :1]
    # Shadows on plastic lean to its own colour, never to black.
    light = 1 - np.clip((0.97 - light) / 0.97, 0, 1) ** 1.1
    rgb = np.array([int(color[i : i + 2], 16) / 255 for i in (1, 3, 5)])
    shade = rgb * np.array([0.52, 0.58, 0.72])
    pixels = np.ones((size, size, 4))
    pixels[..., :3] = shade + (rgb - shade) * light
    painted = bpy.data.images.new(f"{obj.name}Color", size, size)
    painted.pixels = pixels.ravel()
    painted.filepath_raw = str(Path(tempfile.mkdtemp()) / f"{obj.name}.png")
    painted.file_format = "PNG"
    painted.save()
    own = mat.copy()
    own.name = f"{mat.name}{obj.name}"
    node = own.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = painted
    own.node_tree.links.new(node.outputs["Color"], own.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
    for i, slot in enumerate(obj.data.materials):
        if slot == mat:
            obj.data.materials[i] = own


emblem = badge("Emblem", 0.15, (0, -1.008, -0.615), 1, WHITE)
scene.render.engine = "CYCLES"
scene.cycles.samples = 256
world = bpy.data.worlds.new("World")
scene.world = world
world.light_settings.distance = 0.5
for obj in (*eyes, *mouths, *arms, drop, gloss, emblem):
    obj.hide_render = True
paint_shadows(shell, WHITE, "#f6f5f2", 1024)
paint_shadows(base, BLUE, "#1f56dc", 512)

# --- Hierarchy and export ------------------------------------------------------
root = bpy.data.objects.new("Brix", None)
scene.collection.objects.link(root)
for obj in [shell, base, ports, screws, reel, feed, visor, gloss, bezel, cap, nozzle, drop, emblem, *eyes, *mouths, *arms]:
    obj.parent = root

triangles = 0
for obj in root.children:
    obj.data.calc_loop_triangles()
    triangles += len(obj.data.loop_triangles)

bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_yup=True, export_apply=True, export_animations=False, export_materials="EXPORT", export_image_format="WEBP", export_image_quality=82, export_vertex_color="MATERIAL")
print(f"{OUT.name}: {triangles} triangles, {OUT.stat().st_size / 1024:.0f} KB", file=sys.stderr)
