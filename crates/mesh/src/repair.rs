use crate::geometry::Vec3;
use crate::mesh::{Mesh, MeshReport, PointHasher};
use serde::Serialize;
use smallvec::SmallVec;
use std::collections::{BTreeMap, HashMap};
use std::hash::BuildHasherDefault;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepairReport {
    pub removed_degenerate: usize,
    pub welded_vertices: usize,
    pub flipped_normals: bool,
    pub removed_duplicate_faces: usize,
    pub filled_holes: usize,
    pub watertight_after: bool,
}

/// The faces on a side. Nearly every side has one, so the list only goes to the
/// heap past two.
type Faces = SmallVec<[u32; 2]>;

/// A side of a triangle, in the direction its winding walks it.
type Sides = HashMap<(u32, u32), Faces, BuildHasherDefault<PointHasher>>;

/// Triangles thinner than this (mm) are lines, not faces.
const FLAT: f32 = 1e-5;

/// Repairs common mesh defects deterministically: welds near-duplicate
/// vertices, drops collapsed, repeated and folded faces, turns stray faces the
/// way their neighbours look, removes flat slivers without tearing the surface
/// around them, caps holes and turns an inside-out shell. A mesh this would
/// leave worse comes back as it was.
pub fn repair_mesh(mesh: &Mesh) -> (Mesh, RepairReport) {
    let mut report = RepairReport {
        removed_degenerate: 0,
        welded_vertices: 0,
        flipped_normals: false,
        removed_duplicate_faces: 0,
        filled_holes: 0,
        watertight_after: false,
    };

    if mesh.triangles.is_empty() || mesh.vertices.is_empty() {
        return (Mesh::default(), report);
    }

    // Weld near-duplicate vertices on a 1e-4 mm grid.
    const LOST: u32 = u32::MAX;
    let mut vertices: Vec<Vec3> = Vec::with_capacity(mesh.vertices.len());
    let mut remap: Vec<u32> = Vec::with_capacity(mesh.vertices.len());
    let mut grid: HashMap<[i64; 3], u32, BuildHasherDefault<PointHasher>> =
        HashMap::with_capacity_and_hasher(mesh.vertices.len(), Default::default());
    for &v in &mesh.vertices {
        if !v.is_finite() {
            remap.push(LOST);
            continue;
        }
        let key = [v.x, v.y, v.z].map(|c| (f64::from(c) * 10_000.0).round() as i64);
        if let Some(&idx) = grid.get(&key) {
            remap.push(idx);
            report.welded_vertices += 1;
        } else {
            let idx = u32::try_from(vertices.len()).unwrap_or(LOST);
            vertices.push(v);
            grid.insert(key, idx);
            remap.push(idx);
        }
    }

    // Drop faces that collapsed to a line. Of a repeated face one stays; a
    // face and its own back are a fold of no thickness, so both go.
    let mut triangles: Vec<[u32; 3]> = Vec::with_capacity(mesh.triangles.len());
    let mut copies: HashMap<[u32; 3], i32, BuildHasherDefault<PointHasher>> =
        HashMap::with_capacity_and_hasher(mesh.triangles.len(), Default::default());
    for tri in &mesh.triangles {
        let [a, b, c] = tri.map(|i| remap[i as usize]);
        if a == b || b == c || c == a || [a, b, c].contains(&LOST) {
            report.removed_degenerate += 1;
            continue;
        }
        let (key, turn) = face_key([a, b, c]);
        *copies.entry(key).or_insert(0) += turn;
        triangles.push([a, b, c]);
    }
    let before = triangles.len();
    triangles.retain(|&tri| {
        let (key, turn) = face_key(tri);
        let left = copies.get_mut(&key).expect("every face was counted");
        let keep = *left * turn > 0;
        if keep {
            *left = 0;
        }
        keep
    });
    report.removed_duplicate_faces = before - triangles.len();

    let mut repaired = Mesh {
        vertices,
        triangles,
    };
    report.flipped_normals = turn_stray_faces(&mut repaired);
    report.removed_degenerate += remove_flat(&mut repaired);
    report.filled_holes = fill_boundary_loops(&mut repaired);
    if report.filled_holes > 0 {
        remove_flat(&mut repaired);
    }

    // Turn the whole shell if it still points inward.
    let mut after = repaired.report();
    if after.is_inverted {
        for tri in &mut repaired.triangles {
            tri.swap(1, 2);
        }
        report.flipped_normals = true;
        after.is_inverted = false;
    }

    let faults = |r: &MeshReport| r.unpaired_edges + r.non_manifold_edges;
    let was = mesh.report();
    if !was.is_inverted && faults(&after) > faults(&was) {
        report = RepairReport {
            removed_degenerate: 0,
            welded_vertices: 0,
            flipped_normals: false,
            removed_duplicate_faces: 0,
            filled_holes: 0,
            watertight_after: was.is_watertight,
        };
        return (mesh.clone(), report);
    }
    report.watertight_after = after.is_watertight;
    (repaired, report)
}

/// Closing a mesh by more than this much of its surface would invent a shape
/// (a lone sheet turned into a block), so that is left for the person to ask.
const HEAL_GROWTH: f64 = 1.5;

/// What opening a file does with a damaged mesh: repairs it when that closes
/// it without changing the part, so nobody has to ask for it. A sound mesh is
/// not touched, and one that stays damaged comes back as it was, reported so.
pub fn heal(mut mesh: Mesh) -> (Mesh, MeshReport) {
    let mut report = mesh.report();
    if report.is_watertight {
        if report.is_inverted {
            for tri in &mut mesh.triangles {
                tri.swap(1, 2);
            }
            report.is_inverted = false;
        }
        return (mesh, report);
    }
    let (repaired, _) = repair_mesh(&mesh);
    let after = repaired.report();
    let same_part = after.surface_area_mm2 <= report.surface_area_mm2 * HEAL_GROWTH;
    if after.is_watertight && !after.is_inverted && same_part {
        (repaired, after)
    } else {
        (mesh, report)
    }
}

/// The same three corners in one order, and which way round they were.
fn face_key([a, b, c]: [u32; 3]) -> ([u32; 3], i32) {
    let mut key = [a, b, c];
    key.sort_unstable();
    let forward = key == [a, b, c] || key == [b, c, a] || key == [c, a, b];
    (key, if forward { 1 } else { -1 })
}

fn sides_of([a, b, c]: [u32; 3]) -> [(u32, u32); 3] {
    [(a, b), (b, c), (c, a)]
}

fn all_sides(mesh: &Mesh) -> Sides {
    let mut sides = Sides::with_capacity_and_hasher(mesh.triangles.len() * 3, Default::default());
    for (i, &tri) in mesh.triangles.iter().enumerate() {
        for side in sides_of(tri) {
            sides.entry(side).or_default().push(i as u32);
        }
    }
    sides
}

/// Turns the faces that look the other way than the faces they touch.
/// In each connected piece the majority wins. Tells whether any turned.
fn turn_stray_faces(mesh: &mut Mesh) -> bool {
    let sides = all_sides(mesh);
    // Two faces walking a side in the same direction look opposite ways.
    if !sides
        .iter()
        .any(|(&(u, v), f)| f.len() == 2 && !sides.contains_key(&(v, u)))
    {
        return false;
    }
    let mut turned: Vec<Option<bool>> = vec![None; mesh.triangles.len()];
    let mut any = false;
    for seed in 0..mesh.triangles.len() {
        if turned[seed].is_some() {
            continue;
        }
        turned[seed] = Some(false);
        let mut piece = vec![seed];
        let mut at = 0;
        while let Some(&i) = piece.get(at) {
            at += 1;
            for (u, v) in sides_of(mesh.triangles[i]) {
                let same = sides.get(&(u, v)).map_or(&[][..], Faces::as_slice);
                let back = sides.get(&(v, u)).map_or(&[][..], Faces::as_slice);
                if same.len() + back.len() != 2 {
                    continue;
                }
                for (faces, flip) in [(same, true), (back, false)] {
                    for &n in faces {
                        let n = n as usize;
                        if n != i && turned[n].is_none() {
                            turned[n] = turned[i].map(|t| t != flip);
                            piece.push(n);
                        }
                    }
                }
            }
        }
        let count = piece.iter().filter(|&&i| turned[i] == Some(true)).count();
        let turn = count * 2 <= piece.len();
        for &i in &piece {
            if turned[i] == Some(turn) {
                mesh.triangles[i].swap(1, 2);
                any = true;
            }
        }
    }
    any
}

/// Removes the faces with no area. One that is a point on its neighbour's side
/// can't just go, or a crack stays: the neighbour is split at that point.
fn remove_flat(mesh: &mut Mesh) -> usize {
    let flat = |mesh: &Mesh, tri: [u32; 3]| {
        let [a, b, c] = tri.map(|i| mesh.vertices[i as usize]);
        let longest = (b - a).length().max((c - b).length()).max((a - c).length());
        (b - a).cross(c - a).length() <= FLAT * longest
    };
    let mut todo: Vec<u32> = (0..mesh.triangles.len() as u32)
        .filter(|&i| flat(mesh, mesh.triangles[i as usize]))
        .collect();
    if todo.is_empty() {
        return 0;
    }
    let mut sides = all_sides(mesh);
    let mut gone = vec![false; mesh.triangles.len()];
    let before = mesh.triangles.len();
    // Each split halves a side, so this ends; the limit is for safety.
    let mut budget = todo.len() * 16;
    while let Some(i) = todo.pop() {
        if gone[i as usize] || budget == 0 {
            continue;
        }
        budget -= 1;
        let tri = mesh.triangles[i as usize];
        if !flat(mesh, tri) {
            continue;
        }
        // The longest side, and the point lying on it.
        let length =
            |(u, v): (u32, u32)| (mesh.vertices[v as usize] - mesh.vertices[u as usize]).length();
        let k = (0..3)
            .max_by(|&x, &y| length(sides_of(tri)[x]).total_cmp(&length(sides_of(tri)[y])))
            .unwrap_or(0);
        let (u, v, w) = (tri[k], tri[(k + 1) % 3], tri[(k + 2) % 3]);
        let Some(&[n]) = sides.get(&(v, u)).map(Faces::as_slice) else {
            continue;
        };
        if sides.get(&(u, v)).is_none_or(|f| f.len() != 1) {
            continue;
        }
        let other = mesh.triangles[n as usize];
        let Some(&d) = other.iter().find(|&&p| p != u && p != v) else {
            continue;
        };
        let replaced = if d == w {
            // The two lie on each other: what they touch closes up.
            None
        } else {
            if sides.contains_key(&(w, d)) || sides.contains_key(&(d, w)) {
                continue;
            }
            Some([(i, [v, w, d]), (n, [w, u, d])])
        };
        for (t, face) in [(i, tri), (n, other)] {
            for side in sides_of(face) {
                if let Some(faces) = sides.get_mut(&side) {
                    faces.retain(|f| *f != t);
                    if faces.is_empty() {
                        sides.remove(&side);
                    }
                }
            }
        }
        match replaced {
            None => {
                gone[i as usize] = true;
                gone[n as usize] = true;
            }
            Some(faces) => {
                for (t, face) in faces {
                    mesh.triangles[t as usize] = face;
                    for side in sides_of(face) {
                        sides.entry(side).or_default().push(t);
                    }
                    todo.push(t);
                }
            }
        }
    }
    let mut i = 0;
    mesh.triangles.retain(|_| {
        i += 1;
        !gone[i - 1]
    });
    before - mesh.triangles.len()
}

/// Caps every closed loop of open sides.
fn fill_boundary_loops(mesh: &mut Mesh) -> usize {
    let mut sides = all_sides(mesh);
    // Where a cap goes on from each point: against the open side's direction.
    let mut next: BTreeMap<u32, Vec<u32>> = BTreeMap::new();
    for (&(u, v), faces) in &sides {
        if faces.len() == 1 && !sides.contains_key(&(v, u)) {
            next.entry(v).or_default().push(u);
        }
    }
    for to in next.values_mut() {
        to.sort_unstable();
    }

    let mut filled = 0usize;
    let starts: Vec<u32> = next.keys().copied().collect();
    for start in starts {
        // Walk on; coming back to a point already on the way closes a loop.
        while next.get(&start).is_some_and(|to| !to.is_empty()) {
            let mut way = vec![start];
            let mut place: HashMap<u32, usize> = HashMap::from([(start, 0)]);
            while let Some(to) = way
                .last()
                .and_then(|at| next.get_mut(at))
                .and_then(Vec::pop)
            {
                if let Some(&from) = place.get(&to) {
                    if way.len() - from >= 3 && triangulate_loop(mesh, &mut sides, &way[from..]) {
                        filled += 1;
                    }
                    for p in way.drain(from + 1..) {
                        place.remove(&p);
                    }
                } else {
                    place.insert(to, way.len());
                    way.push(to);
                }
            }
        }
    }
    filled
}

fn triangulate_loop(mesh: &mut Mesh, sides: &mut Sides, loop_verts: &[u32]) -> bool {
    let first = mesh.triangles.len();
    if !cap(mesh, loop_verts) {
        return false;
    }
    // A cap's inner line where the surface already has a side would give that
    // side four faces: meet in a new point in the middle instead.
    let n = loop_verts.len();
    let place: HashMap<u32, usize> = loop_verts.iter().zip(0..).map(|(&v, i)| (v, i)).collect();
    let inner = |(u, v): (u32, u32)| (place[&u] + 1) % n != place[&v];
    let clash = mesh.triangles[first..].iter().any(|&tri| {
        sides_of(tri).into_iter().any(|(u, v)| {
            inner((u, v))
                && inner((v, u))
                && (sides.contains_key(&(u, v)) || sides.contains_key(&(v, u)))
        })
    });
    if clash {
        mesh.triangles.truncate(first);
        let sum = loop_verts
            .iter()
            .fold(Vec3::default(), |sum, &v| sum + mesh.vertices[v as usize]);
        let middle = mesh.vertices.len() as u32;
        mesh.vertices.push(sum * (1.0 / n as f32));
        for i in 0..n {
            let (u, v) = (loop_verts[i], loop_verts[(i + 1) % n]);
            mesh.triangles.push([u, v, middle]);
        }
    }
    for (i, &tri) in mesh.triangles.iter().enumerate().skip(first) {
        for side in sides_of(tri) {
            sides.entry(side).or_default().push(i as u32);
        }
    }
    true
}

/// Covers a closed loop with faces between its own points.
fn cap(mesh: &mut Mesh, loop_verts: &[u32]) -> bool {
    if loop_verts.len() == 3 {
        mesh.triangles
            .push([loop_verts[0], loop_verts[1], loop_verts[2]]);
        return true;
    }

    // Newell's method gives the loop's consistent normal direction.
    let mut normal = Vec3::default();
    let n = loop_verts.len();
    for i in 0..n {
        let a = mesh.vertices[loop_verts[i] as usize];
        let b = mesh.vertices[loop_verts[(i + 1) % n] as usize];
        normal.x += (a.y - b.y) * (a.z + b.z);
        normal.y += (a.z - b.z) * (a.x + b.x);
        normal.z += (a.x - b.x) * (a.y + b.y);
    }
    let nlen = normal.length();
    if nlen < 1e-6 {
        return false;
    }
    let n_unit = normal * (1.0 / nlen);
    let ref_vec = if n_unit.z.abs() < 0.9 {
        Vec3::new(0.0, 0.0, 1.0)
    } else {
        Vec3::new(1.0, 0.0, 0.0)
    };
    let u_axis = ref_vec.cross(n_unit);
    let u_len = u_axis.length();
    if u_len < 1e-6 {
        return false;
    }
    let u_unit = u_axis * (1.0 / u_len);
    let v_unit = n_unit.cross(u_unit);
    let origin = mesh.vertices[loop_verts[0] as usize];

    let mut coords = Vec::with_capacity(n * 2);
    for &vi in loop_verts {
        let rel = mesh.vertices[vi as usize] - origin;
        coords.push(f64::from(rel.dot(u_unit)));
        coords.push(f64::from(rel.dot(v_unit)));
    }

    let Ok(indices) = earcutr::earcut(&coords, &[], 2) else {
        return false;
    };
    if indices.len() < 3 {
        return false;
    }

    for chunk in indices.as_chunks::<3>().0 {
        let i0 = loop_verts[chunk[0]];
        let i1 = loop_verts[chunk[1]];
        let i2 = loop_verts[chunk[2]];
        let va = mesh.vertices[i0 as usize];
        let vb = mesh.vertices[i1 as usize];
        let vc = mesh.vertices[i2 as usize];
        let tri_n = (vb - va).cross(vc - va);
        if tri_n.dot(n_unit) >= 0.0 {
            mesh.triangles.push([i0, i1, i2]);
        } else {
            mesh.triangles.push([i0, i2, i1]);
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::cube;

    #[test]
    fn repairs_inverted_degenerate_duplicate_and_open_hole_cube() {
        let mut broken = cube(10.0);
        // Remove the top face (2 triangles = 1 quad hole).
        broken.triangles.remove(2);
        broken.triangles.remove(2);
        // Flip remaining triangles inside-out.
        for t in &mut broken.triangles {
            t.swap(1, 2);
        }
        // Add a duplicate triangle and a degenerate one.
        broken.triangles.push(broken.triangles[0]);
        broken.triangles.push([0, 0, 1]);

        let (repaired, report) = repair_mesh(&broken);
        assert_eq!(report.removed_degenerate, 1);
        assert_eq!(report.removed_duplicate_faces, 1);
        assert_eq!(report.filled_holes, 1);
        assert!(report.flipped_normals);
        assert!(report.watertight_after);
        assert!(repaired.report().is_watertight);
        assert!(!repaired.report().is_inverted);
    }

    #[test]
    fn opening_heals_what_it_can_and_reports_the_rest() {
        let sound = cube(10.0);
        let (same, report) = heal(sound.clone());
        assert_eq!(same.triangles, sound.triangles);
        assert!(report.is_watertight);

        let mut inverted = cube(10.0);
        for t in &mut inverted.triangles {
            t.swap(1, 2);
        }
        let (turned, report) = heal(inverted);
        assert!(report.is_watertight && !report.is_inverted);
        assert_eq!(turned.report(), report);

        let mut torn = cube(10.0);
        torn.triangles.remove(5);
        torn.triangles[3].swap(1, 2);
        let (closed, report) = heal(torn);
        assert!(report.is_watertight, "{report:?}");
        assert!((closed.report().volume_mm3 - 1000.0).abs() < 1e-3);

        // A lone sheet is not a part: it stays as it came, and is reported.
        let sheet = Mesh {
            vertices: cube(10.0).vertices,
            triangles: cube(10.0).triangles[..2].to_vec(),
        };
        let (kept, report) = heal(sheet.clone());
        assert_eq!(kept.triangles, sheet.triangles);
        assert!(!report.is_watertight);
    }

    /// Twelve faces of a box, two of them split so a flat face fills a crack.
    #[test]
    fn a_flat_face_goes_without_leaving_a_crack() {
        let mut m = cube(10.0);
        let [a, b, c] = m.triangles[0];
        // Cut the longest side only on this face; a sliver joins the point.
        let side = |i: u32, j: u32| (m.vertices[j as usize] - m.vertices[i as usize]).length();
        let turns = [[a, b, c], [b, c, a], [c, a, b]];
        let [u, v, w] = turns
            .into_iter()
            .max_by(|x, y| side(x[0], x[1]).total_cmp(&side(y[0], y[1])))
            .unwrap();
        let mid = (m.vertices[u as usize] + m.vertices[v as usize]) * 0.5;
        let p = m.vertices.len() as u32;
        m.vertices.push(mid);
        m.triangles[0] = [u, p, w];
        m.triangles.push([p, v, w]);
        m.triangles.push([u, v, p]);
        assert!(m.report().is_watertight);
        assert_eq!(m.report().degenerate_triangles, 1);

        let (fixed, report) = repair_mesh(&m);
        let after = fixed.report();
        assert!(
            after.is_watertight && after.degenerate_triangles == 0,
            "{after:?}"
        );
        assert_eq!(report.filled_holes, 0);
        assert!((after.volume_mm3 - 1000.0).abs() < 1e-3);
    }

    #[test]
    fn turns_only_the_faces_that_look_the_wrong_way() {
        let mut m = crate::Primitive::Sphere.mesh(20.0);
        let whole = m.report().volume_mm3;
        for i in (0..m.triangles.len()).step_by(7) {
            m.triangles[i].swap(1, 2);
        }
        let (fixed, report) = repair_mesh(&m);
        assert!(report.flipped_normals && report.watertight_after);
        assert!((fixed.report().volume_mm3 - whole).abs() < whole * 1e-4);
    }

    #[test]
    fn closes_any_set_of_missing_faces() {
        let ball = crate::Primitive::Sphere.mesh(20.0);
        let whole = ball.report().volume_mm3;
        let mut seed = 7u64;
        for round in 0..60 {
            let mut m = ball.clone();
            m.triangles.retain(|_| {
                seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
                (seed >> 33) % 100 > round % 12
            });
            let (fixed, report) = repair_mesh(&m);
            let after = fixed.report();
            assert!(report.filled_holes > 0);
            assert!(after.is_watertight, "round {round}: {after:?}");
            assert!(
                (after.volume_mm3 - whole).abs() < whole * 0.05,
                "round {round}"
            );
            // The same mesh always gives the same repair.
            assert_eq!(repair_mesh(&m).0.triangles, fixed.triangles);
        }
    }
}
