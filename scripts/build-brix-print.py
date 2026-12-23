"""Builds the printable Brix that the app offers among its ready-made shapes.

    pip install bpy        # Blender as a Python module, needs Python 3.13
    python scripts/build-brix-print.py

The mascot of build-brix-model.py is made for the screen: its arms float, its
face is flat light and its spool hangs in the air. This one is a single closed
solid that prints in one colour and without support: nothing starts in mid-air,
raised details lean at 45 degrees and the arms grow out of the shoulders.

The second file is for printers with several filaments. A dark screen on a
standing Brix would need a filament change on each of its hundred layers (6 h
and 84 g instead of 50 min and 20 g), so there the screen is a plate of its own
that prints lying down, with the eyes on top, and presses into the face.

Front at -Y, standing on Z = 0, in millimetres.
"""

import math
import re
import sys
import zipfile
from pathlib import Path

import bpy  # first: it registers bmesh and mathutils
import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "apps/desktop/src/assets/brand"
DATA = ROOT / "crates/mesh/data"
HEIGHT = 50.0
# The drawing uses the mascot's units, with a body 2 wide, and is scaled at the end.
CHAMFER, ROUND = 0.27, 0.15
# The rounded lower edge is nearly level at first; the cut leaves only what prints cleanly.
FLOOR, SEAM = -0.945, -0.51
# The colours of the second file. The eyes are the body's own colour.
BODY, BASE, SCREEN = range(3)
COLORS = ROOT / "apps/desktop/src/features/slicer/brixColors.json"

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
materials = [bpy.data.materials.new(name) for name in ("body", "base", "screen")]


def tint(obj, color):
    """Colours every face; the booleans carry it to the faces that they leave."""
    if not obj.data.materials:
        for material in materials:
            obj.data.materials.append(material)
    obj.data.polygons.foreach_set("material_index", [color] * len(obj.data.polygons))
    return obj


def add(bm):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("part")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("part", mesh)
    scene.collection.objects.link(obj)
    return tint(obj, BODY)


def apply(obj, mod):
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def boolean(obj, tool, operation):
    mod = obj.modifiers.new("bool", "BOOLEAN")
    mod.object, mod.operation, mod.solver = tool, operation, "MANIFOLD"
    apply(obj, mod)
    bpy.data.objects.remove(tool)


def body_block(half, segments=8):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=2 * half)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=CHAMFER, segments=1, affect="EDGES", profile=0.5)
    obj = add(bm)
    mod = obj.modifiers.new("bevel", "BEVEL")
    mod.width, mod.segments, mod.limit_method = ROUND, segments, "ANGLE"
    mod.angle_limit = math.radians(20)
    apply(obj, mod)
    return obj


def box(x0, x1, y0, y1, z0, z1):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=(x1 - x0, y1 - y0, z1 - z0), verts=bm.verts)
    bmesh.ops.translate(bm, vec=((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), verts=bm.verts)
    return add(bm)


def add_two_tone(obj, part):
    """Joins a part in the base's colour up to the seam and in the body's above it.

    The colour ends level, under the raised corners: following them took 17 more changes.
    """
    lower = part.copy()
    lower.data = part.data.copy()
    scene.collection.objects.link(lower)
    boolean(lower, box(-3, 3, -3, 3, -3, SEAM), "INTERSECT")
    boolean(part, box(-3, 3, -3, 3, SEAM, 3), "INTERSECT")
    boolean(obj, part, "UNION")
    boolean(obj, tint(lower, BASE), "UNION")


def base_volume():
    """Everything below the seam: low in the middle of each side, high at the corners."""
    low, high, inner, slope = SEAM, -0.34, 0.44, 0.13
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
        for a, b in (((k, 0), (k + 1, 0)), ((k, n - 1), (k + 1, n - 1)), ((0, k), (0, k + 1)), ((n - 1, k), (n - 1, k + 1))):
            bm.faces.new((top[a[0]][a[1]], top[b[0]][b[1]], bottom[b[0]][b[1]], bottom[a[0]][a[1]]))
    return add(bm)


def loft(loops):
    """A closed solid through loops with the same number of points."""
    bm = bmesh.new()
    rings = [[bm.verts.new(p) for p in loop] for loop in loops]
    for a, b in zip(rings, rings[1:]):
        for i in range(len(a)):
            j = (i + 1) % len(a)
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1])
    return add(bm)


def rounded_rect(half_w, half_h, radius, steps=14):
    points = []
    for cx, cz, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(steps + 1):
            a = math.radians(start + 90 * i / steps)
            points.append((cx * (half_w - radius) + radius * math.cos(a), cz * (half_h - radius) + radius * math.sin(a)))
    return points


def circle(radius, steps=72):
    return [(radius * math.cos(2 * math.pi * i / steps), radius * math.sin(2 * math.pi * i / steps)) for i in range(steps)]


def smile(radius, width, start, end, steps=24, cap=10):
    """A thick arc with round ends."""
    at = lambda r, deg: (r * math.cos(math.radians(deg)), r * math.sin(math.radians(deg)))
    out = [at(radius + width, start + (end - start) * i / steps) for i in range(steps + 1)]
    cx, cz = at(radius, end)
    out += [(cx + width * math.cos(math.radians(end + 180 * i / cap)), cz + width * math.sin(math.radians(end + 180 * i / cap))) for i in range(1, cap)]
    out += [at(radius - width, end - (end - start) * i / steps) for i in range(steps + 1)]
    cx, cz = at(radius, start)
    out += [(cx + width * math.cos(math.radians(start + 180 + 180 * i / cap)), cz + width * math.sin(math.radians(start + 180 + 180 * i / cap))) for i in range(1, cap)]
    return out


def relief(outline, levels, at=(0, 0)):
    """Raises (or, as a cutter, sinks) an outline of the X-Z plane through (grow, y) levels."""
    return loft([[(x + at[0], y, z + at[1]) for x, z in outline(grow)] for grow, y in levels])


def lathe(profile, segments):
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r < 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((*p, z)) for p in circle(r, segments)])
    for a, b in zip(rings, rings[1:]):
        for i in range(segments):
            j = (i + 1) % segments
            bm.faces.new(list(dict.fromkeys([a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]])))
    for ring in (rings[0], rings[-1]):
        if len(ring) > 1:
            bm.faces.new(ring)
    return add(bm)


def moved(obj, matrix):
    obj.data.transform(matrix)
    return obj


def ball(centre, scale, turn=Matrix.Identity(4)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=24, radius=1)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(centre) @ turn @ Matrix.Diagonal((*scale, 1)), verts=bm.verts)
    return add(bm)


def hull(points):
    bm = bmesh.new()
    for p in points:
        bm.verts.new(p)
    result = bmesh.ops.convex_hull(bm, input=bm.verts)
    loose = {v for v in result["geom_interior"] if isinstance(v, bmesh.types.BMVert)}
    bmesh.ops.delete(bm, geom=list(loose), context="VERTS")
    return add(bm)


def brand_mark(steps=3):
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


# The slot for the screen plate keeps the slope of the face down to its floor, so it has
# no flat ceiling and the plate centres itself. THICK is five layers, and the eyes
# add four.
THICK, GAP, SEAT = 0.0498, 0.0075, -0.905


def build(kit):
    # --- Body: the base stands a little proud of the shell, so the seam shows in one colour ---
    brix = body_block(1.0)
    boolean(brix, base_volume(), "DIFFERENCE")
    base = body_block(1.03)
    boolean(base, base_volume(), "INTERSECT")
    # Printed layer lines all the way around, cut to a V so that they have no flat ceiling.
    section = body_block(1.0)
    bm = bmesh.new()
    bm.from_mesh(section.data)
    bpy.data.objects.remove(section)
    cut = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(0, 0, 1))
    outline = sorted(((v.co.x, v.co.y) for v in cut["geom_cut"] if isinstance(v, bmesh.types.BMVert)), key=lambda p: math.atan2(p[1], p[0]))
    bm.free()
    for z in (-0.57, -0.64, -0.71):
        ring = box(-2, 2, -2, 2, z - 0.034, z + 0.034)
        grown = lambda k, h: [(x * k, y * k, z + h) for x, y in outline]
        boolean(ring, loft([grown(1.04, -0.05), grown(1.04, -0.034), grown(1.004, 0), grown(1.04, 0.034), grown(1.04, 0.05)]), "DIFFERENCE")
        boolean(base, ring, "DIFFERENCE")
    add_two_tone(brix, base)

    # --- Face: a sunken screen with a raised frame, eyes and smile ------------------
    FACE = (0, 0.16)
    screen = lambda grow: rounded_rect(0.7 + grow, 0.5 + grow, 0.3 + grow)
    boolean(brix, relief(screen, [(0.12, -0.96), (0.12, -1.0), (0.05, -1.07), (-0.2, -1.07)], FACE), "UNION")
    taper = lambda y: -0.75 * (y + 1.06)
    floor = SEAT if kit else -0.96
    boolean(brix, relief(screen, [(0.0, -1.2), (0.0, -1.06), (taper(floor), floor)], FACE), "DIFFERENCE")
    # What the eyes and the smile stand on: the body, or the plate.
    front = SEAT - THICK
    face = tint(relief(screen, [(taper(front) - GAP, front), (taper(SEAT) - GAP, SEAT)], FACE), SCREEN) if kit else brix
    for side in (-1, 1):
        eye = relief(lambda grow: rounded_rect(0.115 + grow, 0.175 + grow, 0.114 + grow), [(0.05, -0.93), (0.04, -0.965), (0.0, -1.02), (-0.02, -1.035)], (side * 0.29, 0.22))
        if kit:
            boolean(eye, box(-2, 2, -2, front - 0.0398, -2, 2), "DIFFERENCE")
        for x, z, r in ((-0.035, 0.085, 0.043), (0.045, 0.0, 0.026)):
            boolean(eye, relief(lambda grow, r=r: circle(r + grow, 24), [(0, -1.2), (0, front - 0.02 if kit else -0.985)], (side * 0.29 + x, 0.22 + z)), "DIFFERENCE")
        boolean(face, eye, "UNION")
    mouth = relief(lambda grow: smile(0.12, 0.036 + grow, 200, 340), [(0.035, -0.93), (0.025, -0.965), (0.0, -1.0), (-0.008, -1.015)], (0, 0.035))
    if kit:
        boolean(mouth, box(-2, 2, -2, front - 0.0398, -2, 2), "DIFFERENCE")
    boolean(face, mouth, "UNION")

    # --- Back: the spool, on a bracket that carries its underside --------------------
    SPOOL = (0, 0.2)
    spool = relief(lambda grow: circle(0.62 + grow, 96), [(0.0, 0.9), (0.0, 0.98), (-0.05, 1.03), (-0.05, 1.05), (-0.09, 1.05), (-0.09, 1.09), (-0.05, 1.13), (-0.05, 1.17), (-0.07, 1.19)], SPOOL)
    for k in range(6):
        a = math.pi * k / 3
        boolean(spool, relief(lambda grow: circle(0.062 + grow, 28), [(-0.045, 1.14), (0, 1.185), (0, 1.3)], (SPOOL[0] + 0.45 * math.cos(a), SPOOL[1] + 0.45 * math.sin(a))), "DIFFERENCE")
    for outline in brand_mark():
        # Mirrored: it is read from behind. Sunk, since raised bars this thin would break off.
        mark = [(-0.62 * x, 0.62 * z) for x, z in outline]
        boolean(spool, relief(lambda grow, mark=mark: mark, [(0, 1.168), (0, 1.3)], SPOOL), "DIFFERENCE")
    boolean(brix, spool, "UNION")
    wedge = [(0.9, -0.66), (0.98, -0.66), (1.19, -0.45), (1.19, -0.29), (0.9, -0.29)]
    add_two_tone(brix, hull([(x, y, z) for x in (-0.36, 0.36) for y, z in wedge]))

    # --- Sides: shoulders, arms up in a cheer, and screws ---------------------------
    LEAN = math.radians(35)
    for side in (-1, 1):
        outwards = Matrix.Rotation(side * math.pi / 2, 4, "Y")
        boolean(brix, moved(lathe([(0.34, -0.1), (0.34, 0.0), (0.27, 0.07), (0.0, 0.07)], 64), Matrix.Translation((side, 0, 0.0)) @ outwards), "UNION")
        shoulder = Vector((side * 0.98, 0, 0.02))
        arm_turn = Matrix.Translation(shoulder) @ Matrix.Rotation(side * LEAN, 4, "Y")
        sphere = ball(shoulder, (0.17,) * 3)
        points = [v.co.copy() for v in sphere.data.vertices]
        bpy.data.objects.remove(sphere)
        # From a point on the wall below, the shoulder widens at 45 degrees.
        boolean(brix, hull(points + [shoulder - Vector((0, 0, 0.17 * math.sqrt(2)))]), "UNION")
        boolean(brix, moved(lathe([(0.0, -0.1), (0.17, -0.1), (0.17, 0.3), (0.2, 0.4), (0.2, 0.43), (0.17, 0.46), (0.12, 0.5), (0.0, 0.5)], 40), arm_turn), "UNION")
        boolean(brix, moved(ball((0, 0, 0.62), (0.235, 0.205, 0.225)), arm_turn), "UNION")
        thumb = Matrix.Rotation(-side * math.radians(36), 4, "Y")
        boolean(brix, moved(ball((-side * 0.19, -0.02, 0.65), (0.1, 0.1, 0.175), thumb), arm_turn), "UNION")
        for y in (-0.52, 0.52):
            for z in (0.56, -0.2):
                boolean(brix, moved(lathe([(0.07, -0.05), (0.07, 0.0), (0.035, 0.035), (0.0, 0.035)], 24), Matrix.Translation((side, y, z)) @ outwards), "UNION")

    # --- Nozzle: thicker than the drawn one, so that it survives a pocket -----------
    nozzle = [(0.32, -0.05), (0.32, 0.03), (0.29, 0.06), (0.235, 0.06), (0.235, 0.03), (0.2, 0.03), (0.2, 0.06), (0.17, 0.06), (0.17, 0.1)]
    boolean(brix, moved(lathe(nozzle + [(0.0, 0.1)], 64), Matrix.Translation((0, 0, 1))), "UNION")
    boolean(brix, tint(moved(lathe([(0.0, 0.1), (0.17, 0.1), (0.21, 0.14), (0.21, 0.25), (0.18, 0.28), (0.0, 0.28)], 6), Matrix.Translation((0, 0, 1))), BASE), "UNION")
    boolean(brix, tint(moved(lathe([(0.0, 0.26), (0.15, 0.26), (0.15, 0.3), (0.17, 0.32), (0.17, 0.34), (0.08, 0.48), (0.075, 0.53), (0.06, 0.545), (0.0, 0.545)], 48), Matrix.Translation((0, 0, 1))), BASE), "UNION")

    boolean(brix, tint(box(-3, 3, -3, 3, -3, FLOOR), BASE), "DIFFERENCE")
    if kit:
        # Lying on its back, in front of the feet.
        lying = Matrix(((1, 0, 0, 0), (0, 0, 1, -1.85 - FACE[1]), (0, -1, 0, FLOOR + SEAT), (0, 0, 0, 1)))
        boolean(brix, moved(face, lying), "UNION")
    return brix


def save(brix, name):
    # --- One clean solid, in millimetres --------------------------------------------
    scale = HEIGHT / (1.545 - FLOOR)
    brix.data.transform(Matrix.Scale(scale, 4) @ Matrix.Translation((0, 0, -FLOOR)))
    bm = bmesh.new()
    bm.from_mesh(brix.data)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(0.4), verts=bm.verts, edges=bm.edges, delimit={"MATERIAL"})
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-3)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-3, edges=bm.edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.index_update()
    open_edges = sum(1 for e in bm.edges if len(e.link_faces) != 2)
    points = [v.co.copy() for v in bm.verts]
    # Sorted by colour, so that the app only needs to know how many triangles each one has.
    by_color = sorted(bm.faces, key=lambda f: f.material_index)
    faces = [[v.index for v in f.verts] for f in by_color]
    counts = [sum(1 for f in by_color if f.material_index == c) for c in range(len(materials))]
    size = [max(p[i] for p in points) - min(p[i] for p in points) for i in range(3)]
    volume = bm.calc_volume()

    vertices = "".join(f'<vertex x="{p.x:.3f}" y="{p.y:.3f}" z="{p.z:.3f}"/>' for p in points)
    triangles = "".join('<triangle v1="{}" v2="{}" v3="{}"/>'.format(*f) for f in faces)
    model = f'''<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Title">Brix</metadata><resources><object id="1" name="Brix" type="model"><mesh><vertices>{vertices}</vertices><triangles>{triangles}</triangles></mesh></object></resources><build><item objectid="1"/></build></model>'''
    types = '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'
    rels = '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'
    out = DATA / f"{name}.3mf"
    DATA.mkdir(exist_ok=True)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as package:
        for path, text in (("[Content_Types].xml", types), ("_rels/.rels", rels), ("3D/3dmodel.model", model)):
            # A fixed date, so that the same script gives the same file.
            info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            package.writestr(info, text)
    print(f"{out.name}: {len(faces)} triangles, {out.stat().st_size / 1024:.0f} KB, {size[0]:.1f} x {size[1]:.1f} x {size[2]:.1f} mm, {volume / 1000:.1f} cm3, {open_edges} open edges", file=sys.stderr)
    return counts


save(build(kit=False), "brix")
COLORS.write_text('{{ "body": {}, "base": {}, "screen": {} }}\n'.format(*save(build(kit=True), "brix-colors")))
