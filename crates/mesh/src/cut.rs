//! Cutting a mesh in two with a horizontal plane, like the cut tool of Orca
//! and Anycubic Slicer Next. Each half gets a flat cap where it was cut, so
//! both stay closed and print as solids.

use std::collections::{HashMap, HashSet};

use serde::Deserialize;

use crate::boolean::{BoolOp, BooleanError, boolean};
use crate::geometry::{Aabb, Transform, Vec3};
use crate::mesh::{Mesh, MeshBuilder};

/// The two halves of a cut. A half is `None` when the plane misses the part
/// on that side.
#[derive(Debug, Clone)]
pub struct CutParts {
    pub below: Option<Mesh>,
    pub above: Option<Mesh>,
}

/// A mesh edge by its two vertex indices, smaller first.
type Edge = (u32, u32);

/// Vertices closer to the plane than this (mm) lie on it and count as above.
/// Far from the origin of the plate, rounding alone moves a corner 0.00002 mm:
/// taken as off the plane, it leaves slivers that fold onto each other.
const ON_PLANE: f32 = 1e-4;

/// Cuts `mesh` at height `z`. The cap is filled for every closed outline the
/// plane crosses (holes included). Outlines broken by small gaps or by edges
/// that several faces share are joined up; a wide opening stays uncapped.
pub fn cut_at_z(mesh: &Mesh, z: f32) -> CutParts {
    let side: Vec<f32> = mesh
        .vertices
        .iter()
        .map(|v| {
            let d = v.z - z;
            if d.abs() < ON_PLANE { ON_PLANE } else { d }
        })
        .collect();
    let mut below = MeshBuilder::with_capacity(mesh.triangles.len());
    let mut above = MeshBuilder::with_capacity(mesh.triangles.len());
    // Where each crossing edge meets the plane, worked out once per edge so
    // the two triangles sharing it get the very same point.
    let mut crossing: HashMap<Edge, Vec3> = HashMap::new();
    let mut point = |a: u32, b: u32| -> Vec3 {
        let key = (a.min(b), a.max(b));
        *crossing.entry(key).or_insert_with(|| {
            let (p, q) = (mesh.vertices[key.0 as usize], mesh.vertices[key.1 as usize]);
            let (dp, dq) = (side[key.0 as usize], side[key.1 as usize]);
            // A corner on the plane is its own crossing.
            if dp == ON_PLANE || dq == ON_PLANE {
                let on = if dp == ON_PLANE { p } else { q };
                return Vec3::new(on.x, on.y, z);
            }
            let t = dp / (dp - dq);
            Vec3::new(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, z)
        })
    };
    // Cut outline pieces, with the solid on their left seen from above.
    let mut links: Vec<[Vec3; 2]> = Vec::new();

    let add = |half: &mut MeshBuilder, [a, b, c]: [Vec3; 3]| {
        // A corner right by the plane rounds onto it and leaves a triangle
        // folded flat, which closes nothing.
        if a != b && b != c && c != a {
            half.triangle(a, b, c);
        }
    };

    for &[a, b, c] in &mesh.triangles {
        let ids = [a, b, c];
        let up = ids.map(|i| side[i as usize] > 0.0);
        let count = up.iter().filter(|&&u| u).count();
        let v = |i: u32| {
            let p = mesh.vertices[i as usize];
            if side[i as usize] == ON_PLANE {
                Vec3::new(p.x, p.y, z)
            } else {
                p
            }
        };
        if count == 3 {
            add(&mut above, [v(a), v(b), v(c)]);
            continue;
        }
        if count == 0 {
            add(&mut below, [v(a), v(b), v(c)]);
            continue;
        }
        // Rotate so the lone vertex (the one on its own side) comes first,
        // keeping the winding.
        let lone_up = count == 1;
        let k = (0..3).find(|&k| up[k] == lone_up).expect("a lone vertex");
        let (l, m, n) = (ids[k], ids[(k + 1) % 3], ids[(k + 2) % 3]);
        let (pm, pn) = (point(l, m), point(l, n));
        let (lone, pair) = if lone_up {
            (&mut above, &mut below)
        } else {
            (&mut below, &mut above)
        };
        add(lone, [v(l), pm, pn]);
        add(pair, [pm, v(m), v(n)]);
        add(pair, [pm, v(n), pn]);
        links.push(if lone_up { [pm, pn] } else { [pn, pm] });
    }

    let loops = outline_loops(&links);
    cap(&mut below, &loops, true);
    cap(&mut above, &loops, false);
    // A part thinner than this is only the cap (the plane touched a flat face).
    let finish = |b: MeshBuilder| {
        Some(b.finish()).filter(|m| m.bounds().is_some_and(|bb| bb.size().z > 1e-3))
    };
    CutParts {
        below: finish(below),
        above: finish(above),
    }
}

/// How to cut, as the cut tool sets it. The plane is given by its own frame:
/// it passes through `origin`, and its local Z (after `rotation`) points to
/// the upper half. Groove and connector places are in that frame.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CutOptions {
    /// A point of the plane, in plate coordinates.
    pub origin: [f32; 3],
    /// Turn from the plane's frame to the plate, as a quaternion (x, y, z, w).
    pub rotation: [f32; 4],
    /// What happens to each half; `None` throws it away.
    pub upper: Option<Placing>,
    pub lower: Option<Placing>,
    #[serde(default)]
    pub joint: Joint,
}

/// How a half lands on the bed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Placing {
    /// Turned as it was before the cut.
    Keep,
    /// Resting on its cut face.
    OnCut,
    /// Upside down.
    Flip,
}

/// What holds the halves together.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Joint {
    /// Flat faces.
    #[default]
    None,
    /// The upper half slides into a dovetail groove of the lower one.
    Dovetail(Groove),
    Connectors {
        list: Vec<Connector>,
        /// Plugs and snaps stand on the upper half instead of the lower one,
        /// for when the lower one prints resting on its cut face.
        #[serde(default)]
        pins_on_upper: bool,
    },
}

/// A dovetail along the plane's local Y.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Groove {
    /// How deep it goes into the lower half, in mm.
    pub depth: f32,
    /// Width of its mouth at the middle, in mm.
    pub width: f32,
    /// Angle between its floor and its sides: 90° is straight, less holds the
    /// halves together.
    pub flap_angle: f32,
    /// Angle between its two sides seen from above: over 0° it narrows along
    /// the way, so the halves wedge tight.
    pub groove_angle: f32,
    /// Room between the halves, in mm.
    pub tolerance: f32,
}

/// One connector on the cut face.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connector {
    pub kind: ConnectorKind,
    pub shape: ConnectorShape,
    /// Narrower at the tip, which is easier to fit together.
    #[serde(default)]
    pub tapered: bool,
    /// Its place on the cut face.
    pub x: f32,
    pub y: f32,
    /// Turn around its own middle, in degrees.
    #[serde(default)]
    pub angle: f32,
    /// Across its corners (its diameter, when round), in mm.
    pub size: f32,
    /// How far it goes into each half, in mm.
    pub depth: f32,
    /// Extra room around it and at its tip, in mm.
    pub size_tolerance: f32,
    pub depth_tolerance: f32,
    /// Snaps: how far the bulge sticks out and how wide the slot is, as a
    /// share of the radius and of the size.
    #[serde(default)]
    pub bulge: f32,
    #[serde(default)]
    pub slot: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConnectorKind {
    /// A pin on one half and a hole in the other.
    Plug,
    /// Holes in both halves and loose pins printed apart.
    Dowel,
    /// A split pin with a bulge that clicks into the hole.
    Snap,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ConnectorShape {
    Triangle,
    Square,
    Hexagon,
    Circle,
}

/// The halves that were kept, and the loose pins for dowel connectors.
#[derive(Debug, Clone)]
pub struct CutResult {
    pub lower: Option<Mesh>,
    pub upper: Option<Mesh>,
    pub dowels: Vec<Mesh>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CutError {
    #[error("the plane misses the part")]
    Missed,
    #[error("the connectors don't fit on the cut face")]
    ConnectorsDontFit,
    #[error("the groove doesn't fit in the part")]
    GrooveDoesntFit,
    #[error(transparent)]
    Boolean(#[from] BooleanError),
}

/// How far connectors and grooves poke past the cut face, so a boolean never
/// meets a face exactly.
const POKE: f32 = 0.5;

/// Cuts a mesh (in plate coordinates) with a plane, adds the joint and turns
/// the halves as asked.
pub fn cut_with(mesh: &Mesh, opts: &CutOptions) -> Result<CutResult, CutError> {
    match cut_closed(mesh, opts) {
        // Files often have hairline gaps along a seam. Closed before the cut
        // they are gone; after it, the cut face itself may be missing.
        Err(CutError::Boolean(BooleanError::NotClosed(_))) => {
            cut_closed(&crate::repair_mesh(mesh).0, opts)
        }
        done => done,
    }
}

fn cut_closed(mesh: &Mesh, opts: &CutOptions) -> Result<CutResult, CutError> {
    let r = turn(opts.rotation).ok_or(CutError::Missed)?;
    // Plate → cut frame: the plane becomes Z = 0.
    let row = |i: usize| {
        let (a, b, c) = (r[0][i], r[1][i], r[2][i]);
        let o = opts.origin;
        [a, b, c, -(a * o[0] + b * o[1] + c * o[2])]
    };
    let to_frame = Transform {
        m: [row(0), row(1), row(2)],
    };
    let from_frame = to_frame.inverse().ok_or(CutError::Missed)?;
    let framed = mesh.transformed(&to_frame);
    let (mut lower, mut upper) = match &opts.joint {
        Joint::Dovetail(groove) => cut_with_groove(&framed, groove)?,
        _ => {
            let parts = cut_at_z(&framed, 0.0);
            let (Some(below), Some(above)) = (parts.below, parts.above) else {
                return Err(CutError::Missed);
            };
            (below, above)
        }
    };
    let mut dowels = Vec::new();
    if let Joint::Connectors {
        list,
        pins_on_upper,
    } = &opts.joint
    {
        dowels = connect(&mut lower, &mut upper, list, *pins_on_upper)?;
    }
    let place = |half: Mesh, how: Placing, is_upper: bool| match how {
        Placing::Keep => half.transformed(&from_frame),
        // In the cut frame the upper half already sits on its cut face.
        Placing::OnCut if is_upper => half,
        Placing::OnCut => half.transformed(&HALF_TURN),
        Placing::Flip => half.transformed(&from_frame).transformed(&HALF_TURN),
    };
    Ok(CutResult {
        lower: opts.lower.map(|how| place(lower, how, false)),
        upper: opts.upper.map(|how| place(upper, how, true)),
        dowels,
    })
}

/// Half a turn around X: what pointed up points down.
const HALF_TURN: Transform = Transform {
    m: [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, -1.0, 0.0, 0.0],
        [0.0, 0.0, -1.0, 0.0],
    ],
};

/// A quaternion as a rotation matrix; `None` when it is no rotation at all.
fn turn([x, y, z, w]: [f32; 4]) -> Option<[[f32; 3]; 3]> {
    let len = (x * x + y * y + z * z + w * w).sqrt();
    if !len.is_finite() || len < 1e-6 {
        return None;
    }
    let (x, y, z, w) = (x / len, y / len, z / len, w / len);
    Some([
        [
            1.0 - 2.0 * (y * y + z * z),
            2.0 * (x * y - z * w),
            2.0 * (x * z + y * w),
        ],
        [
            2.0 * (x * y + z * w),
            1.0 - 2.0 * (x * x + z * z),
            2.0 * (y * z - x * w),
        ],
        [
            2.0 * (x * z - y * w),
            2.0 * (y * z + x * w),
            1.0 - 2.0 * (x * x + y * y),
        ],
    ])
}

/// Splits a mesh (in the cut frame) along Z = 0 with a dovetail down into the
/// lower half. Each half is one boolean with a solid that already has the
/// tongue on it, so no two faces of the tools ever coincide.
fn cut_with_groove(mesh: &Mesh, g: &Groove) -> Result<(Mesh, Mesh), CutError> {
    let b = mesh.bounds().ok_or(CutError::Missed)?;
    if b.min.z >= 0.0 || b.max.z <= 0.0 {
        return Err(CutError::Missed);
    }
    let fits = g.depth > 0.0
        && g.width > 0.0
        && (20.0..=90.0).contains(&g.flap_angle)
        && (0.0..=60.0).contains(&g.groove_angle)
        && g.tolerance >= 0.0
        && g.depth - g.tolerance > 0.2
        && g.depth < -b.min.z;
    if !fits {
        return Err(CutError::GrooveDoesntFit);
    }
    let lower = boolean(mesh, &tongue(&b, g, 0.0)?, BoolOp::Subtract)?;
    let upper = boolean(mesh, &tongue(&b, g, g.tolerance)?, BoolOp::Intersect)?;
    Ok((lower, upper))
}

/// Everything above the cut, with the dovetail's tongue hanging from it,
/// `room` mm smaller on its sides and floor.
fn tongue(b: &Aabb, g: &Groove, room: f32) -> Result<Mesh, CutError> {
    let far = b.size().length() + 2.0;
    let (y0, y1) = (b.min.y - 1.0, b.max.y + 1.0);
    let depth = g.depth - room;
    let (sin, cos) = g.flap_angle.to_radians().sin_cos();
    let lean = (g.groove_angle / 2.0).to_radians().tan();
    // The sides move in by `room` measured straight out from them.
    let mouth = |y: f32| g.width / 2.0 - y * lean - room / sin;
    let floor = |y: f32| mouth(y) + depth * cos / sin;
    if mouth(y0).min(mouth(y1)) < 0.5 {
        return Err(CutError::GrooveDoesntFit);
    }
    let side = far.max(floor(y0).max(floor(y1)) + 1.0);
    let ring = |y: f32| {
        [
            (-side, far),
            (-side, 0.0),
            (-mouth(y), 0.0),
            (-floor(y), -depth),
            (floor(y), -depth),
            (mouth(y), 0.0),
            (side, 0.0),
            (side, far),
        ]
        .map(|(x, z)| Vec3::new(x, y, z))
    };
    let (front, back) = (ring(y0), ring(y1));
    let mut m = MeshBuilder::with_capacity(28);
    let n = front.len();
    for i in 0..n {
        let j = (i + 1) % n;
        m.triangle(front[i], front[j], back[j]);
        m.triangle(front[i], back[j], back[i]);
    }
    // The outline seen from the front, in triangles that stay inside it.
    for [a, c, d] in [
        [0, 1, 2],
        [0, 2, 5],
        [0, 5, 7],
        [5, 6, 7],
        [2, 3, 4],
        [2, 4, 5],
    ] {
        m.triangle(front[a], front[d], front[c]);
        m.triangle(back[a], back[c], back[d]);
    }
    let mut m = m.finish();
    if signed_volume(&m) < 0.0 {
        for t in &mut m.triangles {
            t.swap(1, 2);
        }
    }
    Ok(m)
}

fn signed_volume(m: &Mesh) -> f64 {
    (0..m.triangles.len())
        .map(|i| {
            let [a, b, c] = m.triangle(i);
            f64::from(a.dot(b.cross(c)))
        })
        .sum()
}

/// Puts the connectors on the halves (in the cut frame) and returns the loose pins.
fn connect(
    lower: &mut Mesh,
    upper: &mut Mesh,
    list: &[Connector],
    pins_on_upper: bool,
) -> Result<Vec<Mesh>, CutError> {
    for (i, k) in list.iter().enumerate() {
        let sound = [k.x, k.y, k.angle].iter().all(|v| v.is_finite())
            && (0.5..=500.0).contains(&k.size)
            && (0.5..=500.0).contains(&k.depth)
            && (0.0..=5.0).contains(&k.size_tolerance)
            && (0.0..=5.0).contains(&k.depth_tolerance)
            && (0.0..=0.5).contains(&k.bulge)
            && (0.0..=0.8).contains(&k.slot);
        let clear = list[..i]
            .iter()
            .all(|o| (o.x - k.x).hypot(o.y - k.y) > o.reach() + k.reach());
        if !sound || !clear {
            return Err(CutError::ConnectorsDontFit);
        }
    }
    // What each half loses and gains, all in one boolean each: they never touch.
    let empty = || Mesh {
        vertices: Vec::new(),
        triangles: Vec::new(),
    };
    let (mut up_holes, mut down_holes, mut pins) = (empty(), empty(), empty());
    let mut dowels = Vec::new();
    for k in list {
        let there = |m: Mesh| {
            m.transformed(&Transform {
                m: [
                    [1.0, 0.0, 0.0, k.x],
                    [0.0, 1.0, 0.0, k.y],
                    [0.0, 0.0, 1.0, 0.0],
                ],
            })
        };
        // Below the face a connector is the mirror of itself above it, so its corners line up.
        let under = |m: Mesh| {
            let mut m = m.transformed(&MIRROR_Z);
            if signed_volume(&m) < 0.0 {
                for t in &mut m.triangles {
                    t.swap(1, 2);
                }
            }
            m
        };
        match k.kind {
            ConnectorKind::Dowel => {
                up_holes.append(&there(k.hole()));
                down_holes.append(&there(under(k.hole())));
                dowels.push(k.dowel());
            }
            ConnectorKind::Plug | ConnectorKind::Snap if pins_on_upper => {
                down_holes.append(&there(under(k.hole())));
                pins.append(&there(under(k.pin()?)));
            }
            ConnectorKind::Plug | ConnectorKind::Snap => {
                up_holes.append(&there(k.hole()));
                pins.append(&there(k.pin()?));
            }
        }
    }
    let change = |half: &mut Mesh, tool: &Mesh, op: BoolOp| -> Result<(), CutError> {
        if !tool.triangles.is_empty() {
            *half = boolean(half, tool, op)?;
        }
        Ok(())
    };
    change(upper, &up_holes, BoolOp::Subtract)?;
    change(lower, &down_holes, BoolOp::Subtract)?;
    change(
        if pins_on_upper { upper } else { lower },
        &pins,
        BoolOp::Union,
    )?;
    Ok(dowels)
}

const MIRROR_Z: Transform = Transform {
    m: [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, 0.0],
        [0.0, 0.0, -1.0, 0.0],
    ],
};

/// Share of its width a tapered connector keeps at the tip.
const TAPER: f32 = 0.7;
/// Where along a snap its slot starts and its bulge is widest.
const SLOT_FROM: f32 = 0.2;
const BULGE_AT: f32 = 0.72;

impl Connector {
    fn corners(&self) -> usize {
        match (self.kind, self.shape) {
            // A snap has to bend and click all around.
            (ConnectorKind::Snap, _) | (_, ConnectorShape::Circle) => 48,
            (_, ConnectorShape::Triangle) => 3,
            (_, ConnectorShape::Square) => 4,
            (_, ConnectorShape::Hexagon) => 6,
        }
    }

    /// From the middle to a corner when the flat sides are `room` farther out.
    fn radius(&self, room: f32) -> f32 {
        let half = std::f32::consts::PI / self.corners() as f32;
        self.size / 2.0 + room / half.cos()
    }

    /// Room it takes on the cut face, from its middle.
    fn reach(&self) -> f32 {
        self.radius(self.size_tolerance)
            + match self.kind {
                ConnectorKind::Snap => self.bulge * self.size / 2.0,
                _ => 0.0,
            }
    }

    fn turned(&self, profile: &[(f32, f32)]) -> Mesh {
        turned_solid(profile, self.corners(), self.angle.to_radians())
    }

    /// The hole, from just under the face up into the half above.
    fn hole(&self) -> Mesh {
        let (r, d) = (
            self.radius(self.size_tolerance),
            self.depth + self.depth_tolerance,
        );
        if self.kind == ConnectorKind::Snap {
            let out = r + self.bulge * self.size / 2.0;
            let at = self.depth * BULGE_AT;
            return self.turned(&[
                (-POKE, r),
                (self.depth * 0.5, r),
                (at, out),
                (d.max(at + 0.1), out),
            ]);
        }
        let tip = if self.tapered {
            self.size / 2.0 * TAPER + (r - self.size / 2.0)
        } else {
            r
        };
        self.turned(&[(-POKE, r), (0.0, r), (d, tip)])
    }

    /// The pin that stands on the face, rooted just under it.
    fn pin(&self) -> Result<Mesh, CutError> {
        let (r, d) = (self.size / 2.0, self.depth);
        if self.kind == ConnectorKind::Snap {
            let out = r * (1.0 + self.bulge);
            let solid = self.turned(&[
                (-POKE, r),
                (d * 0.5, r),
                (d * BULGE_AT, out),
                (d, r * (1.0 - self.bulge).min(0.92)),
            ]);
            let (sin, cos) = self.angle.to_radians().sin_cos();
            // The slot lets the two halves of the pin bend in.
            let half = (self.slot * r).max(0.2);
            let slot = brick(
                Vec3::new(-half, -out - 1.0, d * SLOT_FROM),
                Vec3::new(half, out + 1.0, d + 1.0),
            )
            .transformed(&Transform {
                m: [
                    [cos, -sin, 0.0, 0.0],
                    [sin, cos, 0.0, 0.0],
                    [0.0, 0.0, 1.0, 0.0],
                ],
            });
            return Ok(boolean(&solid, &slot, BoolOp::Subtract)?);
        }
        let tip = if self.tapered { r * TAPER } else { r };
        Ok(self.turned(&[(-POKE, r), (0.0, r), (d, tip)]))
    }

    /// The loose pin: as long as both holes, standing on the bed.
    fn dowel(&self) -> Mesh {
        let (r, d) = (self.size / 2.0, self.depth);
        let tip = if self.tapered { r * TAPER } else { r };
        self.turned(&[(0.0, tip), (d, r), (2.0 * d, tip)])
    }
}

/// A closed solid with `corners` sides: its (height, radius) profile, bottom to top.
fn turned_solid(profile: &[(f32, f32)], corners: usize, angle: f32) -> Mesh {
    let n = corners as u32;
    let mut m = Mesh {
        vertices: Vec::with_capacity(profile.len() * corners + 2),
        triangles: Vec::with_capacity(profile.len() * corners * 2),
    };
    for &(z, r) in profile {
        for i in 0..corners {
            let (sin, cos) = (angle + std::f32::consts::TAU * i as f32 / corners as f32).sin_cos();
            m.vertices.push(Vec3::new(r * cos, r * sin, z));
        }
    }
    let rings = profile.len() as u32;
    let (bottom, top) = (rings * n, rings * n + 1);
    m.vertices.push(Vec3::new(0.0, 0.0, profile[0].0));
    m.vertices
        .push(Vec3::new(0.0, 0.0, profile[profile.len() - 1].0));
    for i in 0..n {
        let j = (i + 1) % n;
        m.triangles.push([bottom, j, i]);
        for k in 0..rings - 1 {
            let (a, b) = (k * n, (k + 1) * n);
            m.triangles.push([a + i, a + j, b + j]);
            m.triangles.push([a + i, b + j, b + i]);
        }
        let last = (rings - 1) * n;
        m.triangles.push([top, last + i, last + j]);
    }
    m
}

/// A box between two corners.
fn brick(a: Vec3, b: Vec3) -> Mesh {
    let w = (b.x - a.x) / std::f32::consts::SQRT_2;
    // A four-sided solid on its corners, turned onto its sides and stretched.
    turned_solid(&[(a.z, 1.0), (b.z, 1.0)], 4, std::f32::consts::FRAC_PI_4).transformed(
        &Transform {
            m: [
                [w, 0.0, 0.0, (a.x + b.x) / 2.0],
                [
                    0.0,
                    (b.y - a.y) / std::f32::consts::SQRT_2,
                    0.0,
                    (a.y + b.y) / 2.0,
                ],
                [0.0, 0.0, 1.0, 0.0],
            ],
        },
    )
}

/// Widest break in an outline that is joined with a straight line, in mm.
const MAX_GAP: f32 = 2.0;

/// Chains the outline pieces into closed loops of points, following their
/// direction. Where several loops touch, each one comes out on its own.
/// Loose ends (a damaged mesh) are joined to the nearest one.
fn outline_loops(links: &[[Vec3; 2]]) -> Vec<Vec<Vec3>> {
    let mut points: Vec<Vec3> = Vec::new();
    let mut index: HashMap<[u32; 2], usize> = HashMap::new();
    let mut outs: Vec<Vec<usize>> = Vec::new();
    let mut balance: Vec<i32> = Vec::new();
    for link in links {
        let [from, to] = link.map(|v| {
            // Adding 0.0 turns -0.0 into 0.0, so both are one point.
            *index
                .entry([(v.x + 0.0).to_bits(), (v.y + 0.0).to_bits()])
                .or_insert_with(|| {
                    points.push(v);
                    outs.push(Vec::new());
                    balance.push(0);
                    points.len() - 1
                })
        });
        if from != to {
            outs[from].push(to);
            balance[from] += 1;
            balance[to] -= 1;
        }
    }
    let mut loops: Vec<Vec<usize>> = Vec::new();
    let mut open: Vec<Vec<usize>> = Vec::new();
    // Where the current walk has each point.
    let mut at: Vec<Option<usize>> = vec![None; points.len()];
    let loose = (0..points.len()).filter(|&i| balance[i] > 0);
    for start in loose.chain(0..points.len()).collect::<Vec<_>>() {
        while !outs[start].is_empty() {
            let mut path = vec![start];
            at[start] = Some(0);
            let mut current = start;
            while let Some(next) = outs[current].pop() {
                if let Some(i) = at[next] {
                    let closed = path.split_off(i + 1);
                    for &p in &closed {
                        at[p] = None;
                    }
                    if closed.len() >= 2 {
                        loops.push(std::iter::once(next).chain(closed).collect());
                    }
                } else {
                    at[next] = Some(path.len());
                    path.push(next);
                }
                current = next;
            }
            for &p in &path {
                at[p] = None;
            }
            if path.len() > 1 {
                open.push(path);
            }
        }
    }
    while let Some(mut chain) = open.pop() {
        loop {
            let end = points[chain[chain.len() - 1]];
            let gap = |start: usize| {
                let p = points[start];
                (p.x - end.x).hypot(p.y - end.y)
            };
            let own = gap(chain[0]);
            let near = (0..open.len())
                .map(|i| (i, gap(open[i][0])))
                .min_by(|a, b| a.1.total_cmp(&b.1))
                .filter(|&(_, d)| d < own && d <= MAX_GAP);
            if let Some((i, _)) = near {
                chain.extend(open.swap_remove(i));
                continue;
            }
            if own <= MAX_GAP && chain.len() >= 3 {
                loops.push(chain);
            }
            break;
        }
    }
    loops
        .into_iter()
        .map(|l| l.into_iter().map(|i| points[i]).collect())
        .collect()
}

/// Signed area in XY (positive = counter-clockwise from above).
fn area(points: &[Vec3]) -> f64 {
    let n = points.len();
    (0..n)
        .map(|i| {
            let (a, b) = (points[i], points[(i + 1) % n]);
            f64::from(a.x) * f64::from(b.y) - f64::from(b.x) * f64::from(a.y)
        })
        .sum::<f64>()
        / 2.0
}

fn contains(poly: &[Vec3], p: Vec3) -> bool {
    let mut inside = false;
    let n = poly.len();
    for i in 0..n {
        let (a, b) = (poly[i], poly[(i + n - 1) % n]);
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    inside
}

/// Whether most of `inner` lies inside `outer`, so touching at a corner
/// doesn't decide it.
fn holds(outer: &[Vec3], inner: &[Vec3]) -> bool {
    let step = (inner.len() / 7).max(1);
    let (mut total, mut within) = (0, 0);
    for i in (0..inner.len()).step_by(step) {
        let (a, b) = (inner[i], inner[(i + 1) % inner.len()]);
        total += 1;
        within += usize::from(contains(outer, (a + b) * 0.5));
    }
    within * 2 > total
}

/// Fills the cut outlines. Counter-clockwise loops are solid and clockwise
/// ones are holes in the smallest loop around them, so shells that sit inside
/// one another each get their own cap. The cap faces up on the part below and
/// down on the part above.
fn cap(builder: &mut MeshBuilder, loops: &[Vec<Vec3>], facing_up: bool) {
    let areas: Vec<f64> = loops.iter().map(|l| area(l)).collect();
    let mut holes: Vec<Vec<usize>> = vec![Vec::new(); loops.len()];
    let mut own: Vec<usize> = Vec::new();
    for (i, l) in loops.iter().enumerate() {
        let parent = (0..loops.len())
            .filter(|&j| areas[i] < 0.0 && areas[j] > -areas[i] && holds(&loops[j], l))
            .min_by(|&a, &b| areas[a].total_cmp(&areas[b]));
        match parent {
            Some(j) => holes[j].push(i),
            None => own.push(i),
        }
    }
    for i in own {
        let mut points = loops[i].clone();
        let mut hole_starts = Vec::with_capacity(holes[i].len());
        for &h in &holes[i] {
            hole_starts.push(points.len());
            points.extend_from_slice(&loops[h]);
        }
        // A clockwise loop with nothing around it is a shell turned inside out.
        let up = facing_up == (areas[i] > 0.0);
        for [a, b, c] in fill(&points, &hole_starts) {
            let (a, b, c) = (points[a], points[b], points[c]);
            if up {
                builder.triangle(a, b, c);
            } else {
                builder.triangle(a, c, b);
            }
        }
    }
}

/// Counter-clockwise triangles over an outline (and its holes) that use every
/// one of its points, so the cap meets the sides with no crack.
fn fill(points: &[Vec3], hole_starts: &[usize]) -> Vec<[usize; 3]> {
    let flat: Vec<f64> = points
        .iter()
        .flat_map(|p| [f64::from(p.x), f64::from(p.y)])
        .collect();
    let Ok(ids) = earcutr::earcut(&flat, hole_starts, 2) else {
        return Vec::new();
    };
    let mut tris: Vec<[usize; 3]> = ids.as_chunks::<3>().0.to_vec();
    let turn: f64 = tris.iter().map(|t| area(&t.map(|i| points[i]))).sum();
    if turn < 0.0 {
        for t in &mut tris {
            t.swap(1, 2);
        }
    }
    // Earcut leaves out points in the middle of a straight run. Find the
    // edges that jump over them and split their triangles there.
    let mut ring_next: Vec<usize> = (1..=points.len()).collect();
    let mut ring_prev: Vec<usize> = (0..points.len()).map(|i| i.wrapping_sub(1)).collect();
    let mut from = 0;
    for &to in hole_starts.iter().chain(std::iter::once(&points.len())) {
        ring_next[to - 1] = from;
        ring_prev[from] = to - 1;
        from = to;
    }
    // The filled side is on the left of every ring, or of none.
    let outer = &points[..hole_starts.first().copied().unwrap_or(points.len())];
    let next = if area(outer) > 0.0 {
        ring_next
    } else {
        ring_prev
    };
    let sides: HashSet<(usize, usize)> = tris
        .iter()
        .flat_map(|&[a, b, c]| [(a, b), (b, c), (c, a)])
        .collect();
    let jumps = |a: usize, b: usize| next[a] != b && !sides.contains(&(b, a));
    let mut done = Vec::with_capacity(tris.len());
    let mut edges_done: HashSet<(usize, usize)> = HashSet::new();
    while let Some(t) = tris.pop() {
        let jump = (0..3)
            .map(|k| [t[k], t[(k + 1) % 3], t[(k + 2) % 3]])
            .find(|&[a, b, _]| {
                sides.contains(&(a, b)) && jumps(a, b) && !edges_done.contains(&(a, b))
            });
        let Some([a, b, c]) = jump else {
            done.push(t);
            continue;
        };
        edges_done.insert((a, b));
        let mut run = vec![a];
        let mut at = next[a];
        while at != b && run.len() <= points.len() && on_segment(points[a], points[b], points[at]) {
            run.push(at);
            at = next[at];
        }
        if at != b {
            done.push(t);
            continue;
        }
        run.push(b);
        tris.extend(run.windows(2).map(|w| [w[0], w[1], c]));
    }
    patch(&mut done, &next);
    done
}

/// Adds the slivers earcut drops now and then next to a hole: every ring
/// edge, and every edge inside, ends up with a triangle on its side.
fn patch(tris: &mut Vec<[usize; 3]>, next: &[usize]) {
    let sides: HashSet<(usize, usize)> = tris
        .iter()
        .flat_map(|&[a, b, c]| [(a, b), (b, c), (c, a)])
        .collect();
    // Edges a triangle is still missing on, by where they start.
    let mut wanted: HashMap<usize, Vec<usize>> = HashMap::new();
    for &(a, b) in &sides {
        if next[a] != b && !sides.contains(&(b, a)) {
            wanted.entry(b).or_default().push(a);
        }
    }
    if wanted.is_empty() {
        return;
    }
    for (a, &b) in next.iter().enumerate() {
        if !sides.contains(&(a, b)) {
            wanted.entry(a).or_default().push(b);
        }
    }
    let mut starts: Vec<usize> = wanted.keys().copied().collect();
    starts.sort_unstable();
    for start in starts {
        while let Some(mut at) = wanted.get_mut(&start).and_then(Vec::pop) {
            let mut before = at;
            while let Some(to) = wanted.get_mut(&at).and_then(Vec::pop) {
                if before != at {
                    tris.push([start, before, at]);
                }
                if to == start {
                    break;
                }
                before = at;
                at = to;
            }
        }
    }
}

/// Whether `p` sits on the way from `a` to `b`, within a hair.
fn on_segment(a: Vec3, b: Vec3, p: Vec3) -> bool {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = dx.hypot(dy);
    if len == 0.0 {
        return (p.x - a.x).hypot(p.y - a.y) < 1e-3;
    }
    let along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len;
    let off = ((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
    off.abs() < 1e-3 && along > -1e-3 && along < len + 1e-3
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geometry::Transform;
    use crate::mesh::tests::cube;
    use approx::assert_relative_eq;

    #[test]
    fn cuts_a_cube_into_two_closed_boxes() {
        let cube = cube(10.0);
        let parts = cut_at_z(&cube, 4.0);
        let below = parts.below.unwrap().report();
        let above = parts.above.unwrap().report();
        assert!(below.is_watertight, "{below:?}");
        assert!(above.is_watertight, "{above:?}");
        assert!(!below.is_inverted && !above.is_inverted);
        assert_relative_eq!(below.volume_mm3, 400.0, epsilon = 1e-3);
        assert_relative_eq!(above.volume_mm3, 600.0, epsilon = 1e-3);
        assert_relative_eq!(below.bounds.max.z, 4.0);
        assert_relative_eq!(above.bounds.min.z, 4.0);
    }

    fn opts(z: f32) -> CutOptions {
        CutOptions {
            origin: [10.0, 10.0, z],
            rotation: [0.0, 0.0, 0.0, 1.0],
            upper: Some(Placing::Keep),
            lower: Some(Placing::Keep),
            joint: Joint::None,
        }
    }

    #[test]
    fn a_hairline_gap_along_a_seam_does_not_stop_the_connectors() {
        // A seam whose two sides differ in the last digits, as many exporters
        // write it.
        let mut mesh = crate::Primitive::Cylinder.mesh(40.0);
        let first = mesh.vertices.len() as u32;
        let seam: Vec<u32> = (0..first)
            .filter(|&i| {
                let v = mesh.vertices[i as usize];
                v.x > 19.9 && v.y.abs() < 1e-3
            })
            .collect();
        assert!(!seam.is_empty());
        for &i in &seam {
            let v = mesh.vertices[i as usize];
            mesh.vertices.push(Vec3::new(v.x, v.y - 2e-6, v.z));
        }
        let middle = |t: &[u32; 3]| t.iter().map(|&i| mesh.vertices[i as usize].y).sum::<f32>();
        let under: Vec<bool> = mesh.triangles.iter().map(|t| middle(t) < 0.0).collect();
        for (t, under) in mesh.triangles.iter_mut().zip(under) {
            for i in t.iter_mut().filter(|_| under) {
                if let Some(k) = seam.iter().position(|s| s == i) {
                    *i = first + k as u32;
                }
            }
        }
        assert!(!mesh.report().is_watertight);
        let z = mesh.bounds().unwrap();
        let parts = cut_with(
            &mesh,
            &CutOptions {
                origin: [0.0, 0.0, (z.min.z + z.max.z) / 2.0],
                ..joined(vec![pin(ConnectorKind::Dowel, 0.0, 0.0)])
            },
        )
        .unwrap();
        assert!(parts.lower.unwrap().report().is_watertight);
        assert!(parts.upper.unwrap().report().is_watertight);
    }

    #[test]
    fn halves_through_the_middle_of_round_parts_are_closed() {
        use crate::Primitive;
        // The plane goes right through rows of corners, as the "side" and
        // "front" buttons do on every symmetric part.
        let half = std::f32::consts::FRAC_1_SQRT_2;
        let ways = [
            [0.0, 0.0, 0.0, 1.0],
            [half, 0.0, 0.0, half],
            [0.5, 0.5, 0.5, 0.5],
        ];
        let mut open = Vec::new();
        for shape in [
            Primitive::Cube,
            Primitive::Cylinder,
            Primitive::Sphere,
            Primitive::Cone,
            Primitive::Torus,
            Primitive::Brix,
        ] {
            let mesh = shape.mesh(45.0);
            let size = mesh.bounds().unwrap();
            for to in [0.0, 130.0, 117.3] {
                let placed = mesh.transformed(&Transform {
                    m: [
                        [1.0, 0.0, 0.0, to - (size.min.x + size.max.x) / 2.0],
                        [0.0, 1.0, 0.0, to - (size.min.y + size.max.y) / 2.0],
                        [0.0, 0.0, 1.0, -size.min.z],
                    ],
                });
                for (w, rotation) in ways.into_iter().enumerate() {
                    let parts = cut_with(
                        &placed,
                        &CutOptions {
                            origin: [to, to, (size.max.z - size.min.z) / 2.0],
                            rotation,
                            ..opts(0.0)
                        },
                    )
                    .unwrap();
                    for (side, m) in [("lower", parts.lower), ("upper", parts.upper)] {
                        let r = m.unwrap().report();
                        if !r.is_watertight || r.non_manifold_edges > 0 {
                            open.push(format!("{shape:?} at {to}, way {w}, {side}"));
                        }
                    }
                }
            }
        }
        assert!(open.is_empty(), "{} open: {open:#?}", open.len());
    }

    /// Around X, in degrees.
    fn about_x(deg: f32) -> [f32; 4] {
        let (s, c) = (deg.to_radians() / 2.0).sin_cos();
        [s, 0.0, 0.0, c]
    }

    fn pin(kind: ConnectorKind, x: f32, y: f32) -> Connector {
        Connector {
            kind,
            shape: ConnectorShape::Circle,
            tapered: false,
            x,
            y,
            angle: 0.0,
            size: 5.0,
            depth: 4.0,
            size_tolerance: 0.2,
            depth_tolerance: 0.2,
            bulge: 0.0,
            slot: 0.0,
        }
    }

    fn joined(list: Vec<Connector>) -> CutOptions {
        CutOptions {
            joint: Joint::Connectors {
                list,
                pins_on_upper: false,
            },
            ..opts(15.0)
        }
    }

    fn halves(r: &CutResult) -> (crate::mesh::MeshReport, crate::mesh::MeshReport) {
        let (b, a) = (
            r.lower.as_ref().unwrap().report(),
            r.upper.as_ref().unwrap().report(),
        );
        assert!(b.is_watertight && !b.is_inverted, "{b:?}");
        assert!(a.is_watertight && !a.is_inverted, "{a:?}");
        (b, a)
    }

    #[test]
    fn a_tilted_cut_keeps_the_volume() {
        let cube = cube(20.0);
        let tilted = CutOptions {
            rotation: about_x(30.0),
            ..opts(10.0)
        };
        let (b, a) = halves(&cut_with(&cube, &tilted).unwrap());
        // Through the middle, so the halves are the same size.
        assert_relative_eq!(b.volume_mm3, 4000.0, epsilon = 1.0);
        assert_relative_eq!(a.volume_mm3, 4000.0, epsilon = 1.0);
        // On its cut face, a half rests flat: its lowest face is the cap.
        let laid = CutOptions {
            upper: Some(Placing::OnCut),
            lower: Some(Placing::OnCut),
            ..tilted
        };
        let (b, a) = halves(&cut_with(&cube, &laid).unwrap());
        assert_relative_eq!(a.bounds.min.z, 0.0, epsilon = 1e-3);
        assert_relative_eq!(b.bounds.min.z, 0.0, epsilon = 1e-3);
    }

    #[test]
    fn stands_the_plane_up() {
        let side = CutOptions {
            origin: [10.0, 5.0, 10.0],
            rotation: about_x(90.0),
            ..opts(0.0)
        };
        // Local Z points to -Y, so the upper half is the one in front.
        let (b, a) = halves(&cut_with(&cube(20.0), &side).unwrap());
        assert_relative_eq!(a.volume_mm3, 2000.0, epsilon = 1.0);
        assert_relative_eq!(b.volume_mm3, 6000.0, epsilon = 1.0);
    }

    #[test]
    fn leaves_out_the_half_nobody_wants_and_flips() {
        let only = CutOptions {
            upper: None,
            lower: Some(Placing::Flip),
            ..opts(4.0)
        };
        let r = cut_with(&cube(20.0), &only).unwrap();
        assert!(r.upper.is_none());
        let b = r.lower.unwrap().report();
        assert_relative_eq!(b.volume_mm3, 1600.0, epsilon = 0.1);
        assert_relative_eq!(b.bounds.max.z, 0.0, epsilon = 1e-3);
    }

    #[test]
    fn plugs_move_material_from_top_to_bottom() {
        let cube = cube(30.0);
        let list = vec![
            pin(ConnectorKind::Plug, -2.0, 0.0),
            pin(ConnectorKind::Plug, 10.0, 8.0),
        ];
        let solid = std::f64::consts::PI * 2.5 * 2.5 * 4.0;
        let (b, a) = halves(&cut_with(&cube, &joined(list.clone())).unwrap());
        assert!((b.volume_mm3 - (13500.0 + 2.0 * solid)).abs() < 5.0);
        assert!(a.volume_mm3 < 13500.0 - 2.0 * solid);
        let over = CutOptions {
            joint: Joint::Connectors {
                list,
                pins_on_upper: true,
            },
            ..opts(15.0)
        };
        let (b, a) = halves(&cut_with(&cube, &over).unwrap());
        assert!((a.volume_mm3 - (13500.0 + 2.0 * solid)).abs() < 5.0);
        assert!(b.volume_mm3 < 13500.0 - 2.0 * solid);
    }

    #[test]
    fn dowels_come_as_loose_pins() {
        let cube = cube(30.0);
        let list = vec![
            pin(ConnectorKind::Dowel, -4.0, -4.0),
            pin(ConnectorKind::Dowel, 4.0, 4.0),
        ];
        let r = cut_with(&cube, &joined(list)).unwrap();
        assert_eq!(r.dowels.len(), 2);
        let d = r.dowels[0].report();
        assert!(d.is_watertight && !d.is_inverted);
        assert_relative_eq!(d.bounds.size().z, 8.0);
        let (b, a) = halves(&r);
        assert!(b.volume_mm3 < 13500.0 && a.volume_mm3 < 13500.0);
        let crossed = vec![
            pin(ConnectorKind::Dowel, 0.0, 0.0),
            pin(ConnectorKind::Dowel, 3.0, 0.0),
        ];
        assert_eq!(
            cut_with(&cube, &joined(crossed)).err(),
            Some(CutError::ConnectorsDontFit)
        );
    }

    #[test]
    fn every_connector_leaves_closed_halves_that_fit() {
        use ConnectorKind::{Dowel, Plug, Snap};
        use ConnectorShape::{Circle, Hexagon, Square, Triangle};
        for kind in [Plug, Dowel, Snap] {
            for shape in [Triangle, Square, Hexagon, Circle] {
                for tapered in [false, true] {
                    for pins_on_upper in [false, true] {
                        let k = Connector {
                            shape,
                            tapered,
                            angle: 17.0,
                            bulge: 0.1,
                            slot: 0.3,
                            ..pin(kind, 1.0, 2.0)
                        };
                        let o = CutOptions {
                            joint: Joint::Connectors {
                                list: vec![k],
                                pins_on_upper,
                            },
                            ..opts(15.0)
                        };
                        let r = cut_with(&cube(30.0), &o).unwrap();
                        halves(&r);
                        // Put back together, the halves share nothing, except
                        // a snap's bulge before it clicks.
                        if kind != Snap {
                            let (b, a) = (r.lower.unwrap(), r.upper.unwrap());
                            let shared = boolean(&b, &a, BoolOp::Intersect)
                                .map_or(0.0, |m| m.report().volume_mm3);
                            assert!(shared < 0.01, "{kind:?} {shape:?}: {shared}");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn a_dovetail_locks_the_halves_with_room_between_them() {
        let g = Groove {
            depth: 5.0,
            width: 8.0,
            flap_angle: 60.0,
            groove_angle: 0.0,
            tolerance: 0.1,
        };
        let cut = |g: Groove| {
            let o = CutOptions {
                joint: Joint::Dovetail(g),
                ..opts(15.0)
            };
            cut_with(&cube(30.0), &o)
        };
        // The cube spans -10..20 in the cut frame, so the groove runs all 30 mm.
        let (b, a) = halves(
            &cut(Groove {
                tolerance: 0.0,
                ..g
            })
            .unwrap(),
        );
        let tongue = 30.0 * 5.0 * (8.0 + 5.0 / 60f64.to_radians().tan());
        assert_relative_eq!(a.volume_mm3, 13500.0 + tongue, epsilon = 1.0);
        assert_relative_eq!(b.volume_mm3, 13500.0 - tongue, epsilon = 1.0);
        let loose = cut(g).unwrap();
        let (_, a2) = halves(&loose);
        assert!(a2.volume_mm3 < a.volume_mm3 - 30.0);
        let (b, a) = (loose.lower.unwrap(), loose.upper.unwrap());
        // Lifted straight up by 1 mm, the tongue hits the sides: it holds.
        let lifted = a.transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, 0.0],
                [0.0, 1.0, 0.0, 0.0],
                [0.0, 0.0, 1.0, 1.0],
            ],
        });
        let hits = boolean(&b, &lifted, BoolOp::Intersect).unwrap();
        assert!(hits.report().volume_mm3 > 5.0);
        halves(
            &cut(Groove {
                groove_angle: 6.0,
                ..g
            })
            .unwrap(),
        );
        for bad in [
            Groove { depth: 40.0, ..g },
            Groove {
                groove_angle: 60.0,
                ..g
            },
        ] {
            assert_eq!(cut(bad).err(), Some(CutError::GrooveDoesntFit));
        }
    }

    #[test]
    fn keeps_holes_in_the_cap() {
        // A 20 mm cube with a 10 mm cube hollow inside (inner faces point in).
        let mut hollow = cube(20.0);
        let mut inner = cube(10.0).transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, 5.0],
                [0.0, 1.0, 0.0, 5.0],
                [0.0, 0.0, 1.0, 5.0],
            ],
        });
        for t in &mut inner.triangles {
            t.swap(1, 2);
        }
        hollow.append(&inner);
        let parts = cut_at_z(&hollow, 10.0);
        let below = parts.below.unwrap().report();
        assert!(below.is_watertight, "{below:?}");
        assert_relative_eq!(
            below.volume_mm3,
            20.0 * 20.0 * 10.0 - 10.0 * 10.0 * 5.0,
            epsilon = 1e-2
        );
    }

    #[test]
    fn shells_that_overlap_each_get_a_cap() {
        // A small block sunk into a big one, both solid.
        let mut both = cube(20.0);
        both.append(&cube(5.0).transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, 5.0],
                [0.0, 1.0, 0.0, 5.0],
                [0.0, 0.0, 1.0, 5.0],
            ],
        }));
        let parts = cut_at_z(&both, 7.0);
        for half in [parts.below.unwrap(), parts.above.unwrap()] {
            assert!(half.report().is_watertight, "{:?}", half.report());
        }
    }

    #[test]
    fn blocks_that_share_an_edge_are_capped() {
        let mut both = cube(10.0);
        both.append(&cube(10.0).transformed(&Transform {
            m: [
                [1.0, 0.0, 0.0, 10.0],
                [0.0, 1.0, 0.0, 10.0],
                [0.0, 0.0, 1.0, 0.0],
            ],
        }));
        // One shared edge, so four faces meet on it.
        let mut b = MeshBuilder::with_capacity(24);
        for t in &both.triangles {
            let [p, q, r] = t.map(|i| both.vertices[i as usize]);
            b.triangle(p, q, r);
        }
        let parts = cut_at_z(&b.finish(), 4.0);
        let (below, above) = (parts.below.unwrap().report(), parts.above.unwrap().report());
        assert_eq!((below.open_edges, above.open_edges), (0, 0));
        assert_relative_eq!(below.volume_mm3, 800.0, epsilon = 1e-2);
        assert_relative_eq!(above.volume_mm3, 1200.0, epsilon = 1e-2);
    }

    #[test]
    fn a_missing_face_does_not_lose_the_cap() {
        let mut torn = crate::primitives::Primitive::Cylinder.mesh(20.0);
        let mid = |m: &Mesh, t: &[u32; 3]| {
            let z = t.map(|i| m.vertices[i as usize].z);
            z.iter().any(|&v| v > 8.0) && z.iter().any(|&v| v < 7.0)
        };
        let gone = torn.triangles.iter().position(|t| mid(&torn, t)).unwrap();
        torn.triangles.remove(gone);
        let whole = torn.report().volume_mm3;
        let parts = cut_at_z(&torn, 7.5);
        let (below, above) = (parts.below.unwrap().report(), parts.above.unwrap().report());
        assert!(
            below.open_edges <= 4 && above.open_edges <= 4,
            "{below:?} {above:?}"
        );
        assert_relative_eq!(
            below.volume_mm3 + above.volume_mm3,
            whole,
            max_relative = 0.02
        );
    }

    #[test]
    fn a_plane_that_misses_leaves_one_part() {
        let cube = cube(10.0);
        let parts = cut_at_z(&cube, 15.0);
        assert!(parts.above.is_none());
        assert_eq!(parts.below.unwrap().triangle_count(), cube.triangle_count());
    }

    #[test]
    fn cuts_every_ready_made_shape_into_closed_parts() {
        use crate::primitives::Primitive;
        for kind in [
            Primitive::Cylinder,
            Primitive::Sphere,
            Primitive::Cone,
            Primitive::Torus,
        ] {
            let mesh = kind.mesh(20.0);
            let b = mesh.bounds().unwrap();
            let parts = cut_at_z(&mesh, b.min.z + b.size().z * 0.37);
            let (below, above) = (parts.below.unwrap().report(), parts.above.unwrap().report());
            assert!(
                below.is_watertight && above.is_watertight,
                "{kind:?}: {below:?} {above:?}"
            );
            assert_relative_eq!(
                below.volume_mm3 + above.volume_mm3,
                mesh.report().volume_mm3,
                max_relative = 1e-3
            );
        }
    }

    #[test]
    fn a_plane_on_the_top_face_leaves_no_sliver() {
        let parts = cut_at_z(&cube(10.0), 10.0);
        assert!(parts.above.is_none());
        assert!(parts.below.unwrap().report().is_watertight);
    }
}
