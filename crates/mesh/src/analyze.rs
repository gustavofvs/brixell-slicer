use crate::geometry::Vec3;
use crate::mesh::{Mesh, MeshReport};
use rayon::prelude::*;
use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Severity {
    Ok,
    Warning,
    Critical,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintabilityReport {
    pub mesh: MeshReport,
    pub overhang_area_mm2: f64,
    pub overhang_percent: f32,
    pub overhang_level: Severity,
    pub thin_wall_count: usize,
    pub min_wall_mm: Option<f32>,
    pub thin_wall_level: Severity,
    pub suggested_rotation_deg: [f32; 3],
    pub overhang_reduction_percent: f32,
    pub needs_repair: bool,
}

#[derive(Clone)]
struct TriSample {
    center: Vec3,
    normal: Vec3,
    min: Vec3,
    max: Vec3,
    area: f64,
}

fn tri_sample([a, b, c]: [Vec3; 3]) -> Option<TriSample> {
    let cross = (b - a).cross(c - a);
    let len = cross.length();
    if len < 1e-6 {
        return None;
    }
    Some(TriSample {
        center: (a + b + c) * (1.0 / 3.0),
        normal: cross * (1.0 / len),
        min: a.min(b).min(c),
        max: a.max(b).max(c),
        area: f64::from(len) * 0.5,
    })
}

fn tri_samples(mesh: &Mesh) -> Vec<TriSample> {
    (0..mesh.triangles.len())
        .filter_map(|i| tri_sample(mesh.triangle(i)))
        .collect()
}

/// Spots looked at on the surface, each standing for the same area.
const SPOTS: usize = 800;
/// Share of the surface that has to be that thin: less is the tip of an edge or
/// a letter, not a wall.
const WALL_SHARE: f64 = 0.01;

/// The thinnest wall of the part when it is under `limit` mm, or None.
pub fn thinnest_wall(mesh: &Mesh, limit: f32) -> Option<f32> {
    let count = mesh.triangles.len();
    let area = |i: usize| tri_sample(mesh.triangle(i)).map_or(0.0, |s| s.area);
    let step = (0..count).map(area).sum::<f64>() / SPOTS as f64;
    let mut spots = Vec::with_capacity(SPOTS);
    let mut passed = 0.0;
    for sample in (0..count).filter_map(|i| tri_sample(mesh.triangle(i))) {
        passed += sample.area;
        while spots.len() < SPOTS && passed > (spots.len() as f64 + 0.5) * step {
            spots.push(sample.clone());
        }
    }

    // Which spots reach into each cube of space, so a dense part is read only once.
    let side = (limit * 2.0).max(1.0);
    let cell = |v: Vec3| [v.x, v.y, v.z].map(|c| (c / side).floor() as i32);
    let mut near: HashMap<[i32; 3], Vec<usize>> = HashMap::new();
    for (n, spot) in spots.iter().enumerate() {
        let end = spot.center - spot.normal * limit;
        for_cells(
            cell(spot.center.min(end)),
            cell(spot.center.max(end)),
            |c| near.entry(c).or_default().push(n),
        );
    }

    let none = || vec![f32::INFINITY; spots.len()];
    let walls = (0..count)
        .into_par_iter()
        .fold(none, |mut walls, i| {
            let corners = mesh.triangle(i);
            let Some(b) = tri_sample(corners) else {
                return walls;
            };
            let mut test = |n: usize| {
                if let Some(w) = wall_between(&spots[n], &b, &corners, limit) {
                    walls[n] = walls[n].min(w);
                }
            };
            let (low, high) = (cell(b.min), cell(b.max));
            let cells: i64 = (0..3).map(|k| i64::from(high[k] - low[k]) + 1).product();
            if cells > 64 {
                (0..spots.len()).for_each(test);
            } else {
                for_cells(low, high, |c| {
                    near.get(&c).into_iter().flatten().for_each(|&n| test(n));
                });
            }
            walls
        })
        .reduce(none, |a, b| {
            a.iter().zip(&b).map(|(x, y)| x.min(*y)).collect()
        });

    let mut thin: Vec<f32> = walls.into_iter().filter(|w| w.is_finite()).collect();
    thin.sort_by(f32::total_cmp);
    thin.get((SPOTS as f64 * WALL_SHARE) as usize).copied()
}

fn for_cells(low: [i32; 3], high: [i32; 3], mut each: impl FnMut([i32; 3])) {
    for x in low[0]..=high[0] {
        for y in low[1]..=high[1] {
            for z in low[2]..=high[2] {
                each([x, y, z]);
            }
        }
    }
}

/// Thickness from the middle of `a` straight through to `b`, when `b` faces the
/// other way within `limit` and the line does meet it.
fn wall_between(a: &TriSample, b: &TriSample, corners: &[Vec3; 3], limit: f32) -> Option<f32> {
    let facing = a.normal.dot(b.normal);
    if facing > -0.85 {
        return None;
    }
    let depth = (a.center - corners[0]).dot(b.normal) / facing;
    if depth <= 1e-3 || depth > limit {
        return None;
    }
    let p = a.center - a.normal * depth;
    let inside = (0..3).all(|i| {
        let (from, to) = (corners[i], corners[(i + 1) % 3]);
        (to - from).cross(p - from).dot(b.normal) >= -1e-4
    });
    inside.then_some(depth)
}

/// Evaluates overhangs, thin walls relative to `nozzle_diameter`, mesh health,
/// and suggests a bed rotation (XYZ Euler degrees) that reduces overhangs.
pub fn analyze_printability(
    mesh: &Mesh,
    nozzle_diameter: f32,
    overhang_angle_deg: f32,
) -> PrintabilityReport {
    let report = mesh.report();
    let needs_repair = !report.is_watertight;

    if mesh.triangles.is_empty() {
        return PrintabilityReport {
            mesh: report,
            overhang_area_mm2: 0.0,
            overhang_percent: 0.0,
            overhang_level: Severity::Ok,
            thin_wall_count: 0,
            min_wall_mm: None,
            thin_wall_level: Severity::Ok,
            suggested_rotation_deg: [0.0, 0.0, 0.0],
            overhang_reduction_percent: 0.0,
            needs_repair: false,
        };
    }

    let samples = tri_samples(mesh);

    let threshold_sin = overhang_angle_deg.clamp(5.0, 85.0).to_radians().sin();
    let total_area = report.surface_area_mm2.max(1e-6);

    let default_up = Vec3::new(0.0, 0.0, 1.0);
    let (overhang_area, bed_contact_current) =
        eval_orientation(mesh, &samples, default_up, threshold_sin);
    let overhang_percent = ((overhang_area / total_area) * 100.0) as f32;
    let overhang_level = if overhang_area <= 0.5 || overhang_percent < 2.0 {
        Severity::Ok
    } else if overhang_percent < 12.0 {
        Severity::Warning
    } else {
        Severity::Critical
    };

    let (thin_wall_count, min_wall_mm) = detect_thin_walls(&samples, nozzle_diameter.max(0.1));
    let thin_wall_level = match min_wall_mm {
        Some(w) if w < nozzle_diameter * 0.95 => Severity::Critical,
        Some(w) if w < nozzle_diameter * 1.45 => Severity::Warning,
        _ => Severity::Ok,
    };

    let (suggested_rotation_deg, overhang_reduction_percent) = suggest_orientation(
        mesh,
        &samples,
        threshold_sin,
        overhang_area,
        bed_contact_current,
    );

    PrintabilityReport {
        mesh: report,
        overhang_area_mm2: (overhang_area * 100.0).round() / 100.0,
        overhang_percent: (overhang_percent * 10.0).round() / 10.0,
        overhang_level,
        thin_wall_count,
        min_wall_mm: min_wall_mm.map(|v| (v * 100.0).round() / 100.0),
        thin_wall_level,
        suggested_rotation_deg,
        overhang_reduction_percent,
        needs_repair,
    }
}

fn eval_orientation(
    mesh: &Mesh,
    samples: &[TriSample],
    up: Vec3,
    threshold_sin: f32,
) -> (f64, f64) {
    let min_proj = mesh
        .vertices
        .iter()
        .map(|v| v.dot(up))
        .fold(f32::INFINITY, f32::min);
    let bed_tol = 0.35;
    let mut overhang_area = 0.0f64;
    let mut bed_contact = 0.0f64;

    for s in samples {
        let down_dot = s.normal.dot(up * -1.0);
        if down_dot > 0.96 && (s.center.dot(up) - min_proj) <= bed_tol {
            bed_contact += s.area;
            continue;
        }
        if down_dot > threshold_sin && (s.center.dot(up) - min_proj) > bed_tol {
            overhang_area += s.area;
        }
    }
    (overhang_area, bed_contact)
}

fn detect_thin_walls(samples: &[TriSample], nozzle: f32) -> (usize, Option<f32>) {
    if samples.len() < 2 {
        return (0, None);
    }
    let warn_limit = nozzle * 1.5;
    let min_thickness = 0.05f32;
    let stride = (samples.len() / 600).max(1);

    let mut count = 0usize;
    let mut min_found: Option<f32> = None;

    for (i, a) in samples.iter().enumerate().step_by(stride) {
        let mut local_min: Option<f32> = None;
        for (j, b) in samples.iter().enumerate().step_by(stride) {
            if i == j {
                continue;
            }
            // Opposite-facing surfaces within `warn_limit` along `a.normal` look like a wall.
            if a.normal.dot(b.normal) > -0.85 {
                continue;
            }
            let delta = b.center - a.center;
            let perp = delta.dot(a.normal * -1.0);
            if perp < min_thickness || perp > warn_limit {
                continue;
            }
            // Project a.center onto b's plane along -a.normal and check against b's AABB.
            let proj = a.center - a.normal * perp;
            let pad = nozzle * 0.5;
            if proj.x >= b.min.x - pad
                && proj.x <= b.max.x + pad
                && proj.y >= b.min.y - pad
                && proj.y <= b.max.y + pad
                && proj.z >= b.min.z - pad
                && proj.z <= b.max.z + pad
            {
                local_min = Some(local_min.map_or(perp, |m| m.min(perp)));
            }
        }
        if let Some(w) = local_min {
            count += 1;
            min_found = Some(min_found.map_or(w, |m| m.min(w)));
        }
    }

    (count, min_found)
}

fn suggest_orientation(
    mesh: &Mesh,
    samples: &[TriSample],
    threshold_sin: f32,
    current_overhang: f64,
    current_contact: f64,
) -> ([f32; 3], f32) {
    if current_overhang <= 0.5 {
        return ([0.0, 0.0, 0.0], 0.0);
    }

    // Group outward normals to find major planar faces that could sit on the bed (`-up`).
    let mut groups: HashMap<[i32; 3], (f64, Vec3)> = HashMap::new();
    for s in samples {
        let key = [
            (s.normal.x * 30.0).round() as i32,
            (s.normal.y * 30.0).round() as i32,
            (s.normal.z * 30.0).round() as i32,
        ];
        let entry = groups.entry(key).or_insert((0.0, Vec3::default()));
        entry.0 += s.area;
        entry.1 = entry.1 + s.normal * s.area as f32;
    }

    let mut candidates: Vec<(f64, Vec3)> = groups
        .into_values()
        .filter_map(|(area, sum)| {
            let len = sum.length();
            (len > 1e-5).then(|| (area, sum * (-1.0 / len)))
        })
        .collect();
    candidates.sort_by(|a, b| b.0.total_cmp(&a.0));
    candidates.truncate(8);

    // Ensure the 6 axis directions are always tested.
    for axis in [
        Vec3::new(0.0, 0.0, 1.0),
        Vec3::new(0.0, 0.0, -1.0),
        Vec3::new(1.0, 0.0, 0.0),
        Vec3::new(-1.0, 0.0, 0.0),
        Vec3::new(0.0, 1.0, 0.0),
        Vec3::new(0.0, -1.0, 0.0),
    ] {
        candidates.push((0.0, axis));
    }

    let mut best_up = Vec3::new(0.0, 0.0, 1.0);
    let mut best_overhang = current_overhang;
    let mut best_score = current_overhang - current_contact * 0.15;

    for (_, up) in candidates {
        let (ovh, contact) = eval_orientation(mesh, samples, up, threshold_sin);
        let score = ovh - contact * 0.15;
        if score + 0.5 < best_score && ovh + 0.5 < best_overhang {
            best_score = score;
            best_overhang = ovh;
            best_up = up;
        }
    }

    if best_overhang + 0.5 >= current_overhang {
        return ([0.0, 0.0, 0.0], 0.0);
    }

    let reduction = (((current_overhang - best_overhang) / current_overhang) * 100.0) as f32;
    let rot = rotation_to_z_up(best_up);
    (rot, (reduction * 10.0).round() / 10.0)
}

/// Euler XYZ degrees rotating `up` onto `+Z`.
fn rotation_to_z_up(up: Vec3) -> [f32; 3] {
    let target = Vec3::new(0.0, 0.0, 1.0);
    let dot = up.dot(target).clamp(-1.0, 1.0);
    if dot > 0.9995 {
        return [0.0, 0.0, 0.0];
    }
    if dot < -0.9995 {
        return [180.0, 0.0, 0.0];
    }
    let axis = up.cross(target);
    let axis_len = axis.length();
    if axis_len < 1e-6 {
        return [180.0, 0.0, 0.0];
    }
    let k = axis * (1.0 / axis_len);
    let angle = dot.acos();
    let half = angle * 0.5;
    let s = half.sin();
    let (qx, qy, qz, qw) = (k.x * s, k.y * s, k.z * s, half.cos());

    // Rotation matrix from quaternion -> intrinsic XYZ Euler angles.
    let m02 = 2.0 * (qx * qz + qy * qw);
    let m12 = 2.0 * (qy * qz - qx * qw);
    let m22 = 1.0 - 2.0 * (qx * qx + qy * qy);
    let m00 = 1.0 - 2.0 * (qy * qy + qz * qz);
    let m01 = 2.0 * (qx * qy - qz * qw);

    let sy = m02.clamp(-1.0, 1.0);
    let ry = sy.asin();
    let (rx, rz) = if sy.abs() < 0.9999 {
        ((-m12).atan2(m22), (-m01).atan2(m00))
    } else {
        let m21 = 2.0 * (qy * qz + qx * qw);
        let m11 = 1.0 - 2.0 * (qx * qx + qz * qz);
        (m21.atan2(m11), 0.0)
    };

    let deg = |r: f32| {
        let d = (r.to_degrees() * 100.0).round() / 100.0;
        if d == 0.0 { 0.0 } else { d }
    };
    [deg(rx), deg(ry), deg(rz)]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::cube;

    #[test]
    fn closed_cube_has_zero_overhangs_and_no_thin_walls() {
        let report = analyze_printability(&cube(20.0), 0.4, 45.0);
        assert_eq!(report.overhang_level, Severity::Ok);
        assert_eq!(report.thin_wall_level, Severity::Ok);
        assert!(!report.needs_repair);
        assert_eq!(report.suggested_rotation_deg, [0.0, 0.0, 0.0]);
    }

    #[test]
    fn detects_critical_overhang_and_suggests_flipping_upside_down_pyramid() {
        // Inverted pyramid/frustum: small base on z=0, wide top face at z=2,
        // giving ~63 deg overhangs from vertical on all 4 slanted sides.
        let v = vec![
            Vec3::new(4.0, 4.0, 0.0),
            Vec3::new(6.0, 4.0, 0.0),
            Vec3::new(6.0, 6.0, 0.0),
            Vec3::new(4.0, 6.0, 0.0),
            Vec3::new(0.0, 0.0, 2.0),
            Vec3::new(10.0, 0.0, 2.0),
            Vec3::new(10.0, 10.0, 2.0),
            Vec3::new(0.0, 10.0, 2.0),
        ];
        let triangles = vec![
            [0, 2, 1],
            [0, 3, 2], // small bottom
            [4, 5, 6],
            [4, 6, 7], // big top
            [0, 1, 5],
            [0, 5, 4],
            [1, 2, 6],
            [1, 6, 5],
            [2, 3, 7],
            [2, 7, 6],
            [3, 0, 4],
            [3, 4, 7],
        ];
        let mesh = Mesh {
            vertices: v,
            triangles,
        };
        let report = analyze_printability(&mesh, 0.4, 30.0);
        assert_ne!(report.overhang_level, Severity::Ok);
        assert!(report.overhang_reduction_percent > 50.0);
        assert_ne!(report.suggested_rotation_deg, [0.0, 0.0, 0.0]);
    }

    fn slab(thick: f32) -> Mesh {
        let mut m = cube(20.0);
        for v in &mut m.vertices {
            v.x *= thick / 20.0;
        }
        m
    }

    #[test]
    fn measures_a_thin_wall_but_not_the_tip_of_an_edge() {
        let wall = thinnest_wall(&slab(0.6), 0.84).unwrap();
        assert!((wall - 0.6).abs() < 0.01, "{wall}");
        assert_eq!(thinnest_wall(&slab(2.0), 0.84), None);
        assert_eq!(thinnest_wall(&cube(20.0), 0.84), None);

        // A sliver on a big part is an edge or a letter, not a wall.
        let mut part = cube(60.0);
        let sliver = slab(0.1);
        let base = part.vertices.len() as u32;
        part.vertices.extend(
            sliver
                .vertices
                .iter()
                .map(|v| *v * 0.1 + Vec3::new(80.0, 0.0, 0.0)),
        );
        part.triangles
            .extend(sliver.triangles.iter().map(|t| t.map(|i| i + base)));
        assert_eq!(thinnest_wall(&part, 0.84), None);
    }

    #[test]
    fn detects_thin_wall_below_nozzle_diameter() {
        // A 0.25mm thick wall with a 0.4mm nozzle.
        let m = Mesh {
            vertices: vec![
                Vec3::new(0.0, 0.0, 0.0),
                Vec3::new(0.25, 0.0, 0.0),
                Vec3::new(0.25, 10.0, 0.0),
                Vec3::new(0.0, 10.0, 0.0),
                Vec3::new(0.0, 0.0, 10.0),
                Vec3::new(0.25, 0.0, 10.0),
                Vec3::new(0.25, 10.0, 10.0),
                Vec3::new(0.0, 10.0, 10.0),
            ],
            triangles: cube(1.0).triangles,
        };
        let report = analyze_printability(&m, 0.4, 45.0);
        assert_eq!(report.thin_wall_level, Severity::Critical);
        assert!(report.min_wall_mm.unwrap() < 0.3);
    }
}
