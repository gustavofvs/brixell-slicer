"""Builds the 3D model of Brix, the app's mascot, and exports it as GLB.

    pip install bpy        # Blender as a Python module, needs Python 3.13
    python scripts/build-brix-model.py

Every part the app animates (shell, arms, nozzle, each eye shape) is its own
named node; apps/desktop/src/features/slicer/brixStage.ts looks them up by
name, so rename them in both places. Units are arbitrary: the body is 2 wide.
Blender is Z up with the front at -Y; the GLB comes out Y up, front at +Z.
"""

import math
import sys
from pathlib import Path

import bpy  # first: it registers bmesh and mathutils
import bmesh
from mathutils import Matrix, Vector

OUT = Path(__file__).resolve().parent.parent / "apps/desktop/src/assets/brand/brix.glb"
CHAMFER = 0.27

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, color, roughness, metallic=0.0, emission=0.0, alpha=1.0):
    """`color` is sRGB hex; glTF stores linear."""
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
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*linear, 1)
        bsdf.inputs["Emission Strength"].default_value = emission
    return mat


WHITE = material("BrixWhite", "#f1f0ec", 0.38)
BLUE = material("BrixBlue", "#1f4fc8", 0.42)
GROOVE = material("BrixGroove", "#143487", 0.7)
GLASS = material("BrixGlass", "#07101f", 0.08)
BRASS = material("BrixBrass", "#dcae55", 0.28, metallic=0.75)
GLOSS = material("BrixGloss", "#dfe9ff", 0.2, alpha=0.16)
GLOW = material("BrixGlow", "#5eead4", 0.5, emission=1.0)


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


# --- Body: one chamfered cube cut in two along the stepped seam ---------------
VISOR_Z, VISOR_W, VISOR_H, VISOR_R = 0.17, 0.67, 0.5, 0.27

# The outside is rounded before the cuts, whose small corners would limit it.
shell = add("Shell", chamfered_box(1, CHAMFER), WHITE)
soften(shell, 0.045, 3)
boolean(shell, base_volume(WHITE), "DIFFERENCE")
opening = add("opening", prism([(x, z + VISOR_Z) for x, z in rounded_rect(VISOR_W, VISOR_H, VISOR_R, 8)], -1.2, -0.9), WHITE)
boolean(shell, opening, "DIFFERENCE")
for side in (-1, 1):
    hole = lathe([(0.17, -0.1), (0.17, 0.3)], 28)
    bmesh.ops.transform(hole, matrix=Matrix.Translation((side * 1.0, 0, 0.02)) @ Matrix.Rotation(side * math.pi / 2, 4, "Y"), verts=hole.verts)
    boolean(shell, add("hole", hole, WHITE), "DIFFERENCE")
soften(shell, 0.014, 2, 35)
flatten(shell)

base = add("Base", chamfered_box(1, CHAMFER), BLUE)
soften(base, 0.045, 3)
boolean(base, base_volume(BLUE), "INTERSECT")
soften(base, 0.014, 2, 35)
flatten(base)
# Printed layer lines all the way around.
for z in (-0.57, -0.62, -0.67):
    ring = add("ring", box(-2, 2, -2, 2, z - 0.011, z + 0.011), GROOVE)
    boolean(ring, add("core", chamfered_box(0.98, CHAMFER - 0.008), GROOVE), "DIFFERENCE")
    boolean(base, ring, "DIFFERENCE")

ports = []
for side in (-1, 1):
    disc = lathe([(0.0, 0.0), (0.17, 0.0)], 28)
    bmesh.ops.transform(disc, matrix=Matrix.Translation((side * 0.95, 0, 0.02)) @ Matrix.Rotation(side * math.pi / 2, 4, "Y"), verts=disc.verts)
    ports.append(add("port", disc, BLUE))
ports = join("Ports", *ports)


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

EYE_X, EYE_Z = 0.3, 0.13


def stroke(points, width=0.036, sides=8, steps=5):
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


EYES = {
    "Happy": [arc(0.135, 0.135, 178, 2, -0.055)],
    "Open": [[(0, -0.055), (0, 0.055)]],
    "Sleep": [arc(0.12, 0.05, 185, 355, 0.0)],
    "Cross": [[(-0.08, -0.08), (0.08, 0.08)], [(-0.08, 0.08), (0.08, -0.08)]],
}
eyes = []
for label, strokes in EYES.items():
    for side, suffix in ((-1, "R"), (1, "L")):
        width = 0.08 if label == "Open" else 0.04
        parts = [smooth(add("eye", stroke(s, width), GLOW)) for s in strokes]
        eye = join(f"Eye{label}{suffix}", *parts) if len(parts) > 1 else parts[0]
        eye.name = f"Eye{label}{suffix}"
        eye.location = (side * EYE_X, dome(EYE_X, EYE_Z - VISOR_Z) - 0.02, EYE_Z)
        eyes.append(eye)

# --- Nozzle on the head, a brass one pointing up, with a drop of filament ------
collar = add("collar", lathe([(0.115, 0.0), (0.115, 0.07)], 24), BRASS)
soften(collar, 0.012, 2, 40)
hexa = add("hexa", lathe([(0.15, 0.06), (0.175, 0.085), (0.175, 0.2), (0.155, 0.225)], 6), BRASS)
soften(hexa, 0.01, 2, 15)
cone = add("cone", lathe([(0.145, 0.22), (0.05, 0.43), (0.03, 0.435)], 24), BRASS)
soften(cone, 0.008, 2, 40)
nozzle = join("Nozzle", collar, hexa, cone)
nozzle.location = (0, 0, 0.995)
drop = smooth(add("Filament", lathe([(0, 0), (0.022, 0.02), (0.034, 0.055), (0.024, 0.1), (0, 0.17)], 12), GLOW))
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
    limb = smooth(add("limb", lathe(capsule(RADIUS, 0, LENGTH), 28), WHITE))
    band = smooth(add("band", lathe([(RADIUS - 0.01, 0.185), (RADIUS + 0.004, 0.189), (RADIUS + 0.004, 0.221), (RADIUS - 0.01, 0.225)], 28), BLUE))
    arm = join(name, limb, band)
    arm.location = (side * 1.36, -0.12, 0.0)
    arm.rotation_euler = (0, side * math.radians(55), 0)
    arms.append(arm)

# --- Hierarchy and export ------------------------------------------------------
root = bpy.data.objects.new("Brix", None)
scene.collection.objects.link(root)
for obj in [shell, base, ports, visor, gloss, nozzle, drop, *eyes, *arms]:
    obj.parent = root

triangles = 0
for obj in root.children:
    obj.data.calc_loop_triangles()
    triangles += len(obj.data.loop_triangles)

bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_yup=True, export_apply=True, export_texcoords=False, export_animations=False, export_materials="EXPORT")
print(f"{OUT.name}: {triangles} triangles, {OUT.stat().st_size / 1024:.0f} KB", file=sys.stderr)
