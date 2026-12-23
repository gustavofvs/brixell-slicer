//! Fills an area with straight parallel lines.
//!
//! The area is turned so the lines run along X, cut by evenly spaced
//! horizontal lines (scanlines), and each inside stretch becomes one printed
//! line. Scanlines sit on a fixed grid, so the layers above and below line up.

use crate::geom::{Point, Shape};

/// One straight infill line, with the scanline it came from.
#[derive(Debug, Clone, Copy)]
pub struct Line {
    pub a: Point,
    pub b: Point,
    /// Scanline number; neighbours differ by one.
    pub row: i64,
    /// Which direction set it belongs to (grid infill has two).
    pub set: u8,
    /// Where each end sits on the area's outline.
    pub at_a: OnOutline,
    pub at_b: OnOutline,
}

impl OnOutline {
    /// An end that stops inside the area and not on its outline.
    pub const FREE: Self = Self {
        contour: u32::MAX,
        s: 0.0,
    };
}

/// A spot on the outline: which contour (counted over all shapes) and how
/// far along it, in µm from its first point.
#[derive(Debug, Clone, Copy, Default)]
pub struct OnOutline {
    pub contour: u32,
    pub s: f64,
}

/// Lines `spacing` µm apart at `angle_deg`, clipped to `shapes`. Lines shorter
/// than `min_len` µm are dropped.
pub fn lines(shapes: &[Shape], angle_deg: f64, spacing: i32, min_len: i32, set: u8) -> Vec<Line> {
    lines_from(shapes, angle_deg, spacing, min_len, set, Point::new(0, 0))
}

/// Like [`lines`], with the rows laid out from `origin` instead of the bed's
/// corner. Orca lays sparse infill out from each object's centre, so where
/// the lines fall in a small part (and how many there are) follows that.
pub fn lines_from(
    shapes: &[Shape],
    angle_deg: f64,
    spacing: i32,
    min_len: i32,
    set: u8,
    origin: Point,
) -> Vec<Line> {
    if shapes.is_empty() || spacing <= 0 {
        return Vec::new();
    }
    let (sin, cos) = (-angle_deg.to_radians()).sin_cos();
    let rot = |p: Point| -> (f64, f64) {
        let (x, y) = (f64::from(p.x - origin.x), f64::from(p.y - origin.y));
        (x * cos - y * sin, x * sin + y * cos)
    };
    // Back to bed coordinates: rotate by +angle.
    let unrot = |x: f64, y: f64| -> Point {
        Point::new(
            (x * cos + y * sin).round() as i32 + origin.x,
            (-x * sin + y * cos).round() as i32 + origin.y,
        )
    };

    let spacing_f = f64::from(spacing);
    let mut hits: Vec<(i64, f64, OnOutline)> = Vec::new();
    for (ci, contour) in shapes.iter().flatten().enumerate() {
        let n = contour.len();
        if n < 3 {
            continue;
        }
        let pts: Vec<(f64, f64)> = contour.iter().map(|&p| rot(p)).collect();
        let mut along = 0.0;
        for i in 0..n {
            let (x0, y0) = pts[i];
            let (x1, y1) = pts[(i + 1) % n];
            let start = along;
            along += (x1 - x0).hypot(y1 - y0);
            if y0 == y1 {
                continue;
            }
            let (lo, hi) = if y0 < y1 { (y0, y1) } else { (y1, y0) };
            // Rows whose y is in [lo, hi): each crossing is counted once.
            let first = (lo / spacing_f).ceil() as i64;
            let last = (hi / spacing_f).ceil() as i64 - 1;
            for row in first..=last {
                let y = row as f64 * spacing_f;
                let t = (y - y0) / (y1 - y0);
                let at = OnOutline {
                    contour: ci as u32,
                    s: start + t * (along - start),
                };
                hits.push((row, x0 + t * (x1 - x0), at));
            }
        }
    }
    hits.sort_unstable_by(|a, b| a.0.cmp(&b.0).then(a.1.total_cmp(&b.1)));

    let mut out = Vec::new();
    let min_len = f64::from(min_len);
    let mut i = 0;
    while i + 1 < hits.len() {
        let (row, xa, at_a) = hits[i];
        let (row_b, xb, at_b) = hits[i + 1];
        if row != row_b {
            // An odd crossing count only happens with broken loops; skip it.
            i += 1;
            continue;
        }
        if xb - xa >= min_len {
            let y = row as f64 * spacing_f;
            out.push(Line {
                a: unrot(xa, y),
                b: unrot(xb, y),
                row,
                set,
                at_a,
                at_b,
            });
        }
        i += 2;
    }
    out
}

/// Orders lines to keep travel short and joins neighbouring rows into one
/// zig-zag path when the join is short. Returns polylines.
pub fn connect(mut lines: Vec<Line>, max_join: i32, start: Point) -> Vec<Vec<Point>> {
    if lines.is_empty() {
        return Vec::new();
    }
    lines.sort_unstable_by_key(|l| (l.set, l.row));
    let index = Grid::new(&lines);
    let mut used = vec![false; lines.len()];
    let mut left = lines.len();
    let mut paths: Vec<Vec<Point>> = Vec::new();
    let mut pos = start;
    let max_join2 = i64::from(max_join) * i64::from(max_join);

    while left > 0 {
        let (i, reversed) = index.nearest(pos, &lines, &used);
        used[i] = true;
        left -= 1;
        let (a, b) = oriented(&lines[i], reversed);
        let mut path = vec![a, b];
        let mut last = lines[i];
        pos = b;
        // Keep zig-zagging into the next row while it is right there.
        loop {
            let next = neighbour(&lines, &used, &last, pos, max_join2);
            let Some((j, rev)) = next else { break };
            used[j] = true;
            left -= 1;
            let (a, b) = oriented(&lines[j], rev);
            path.push(a);
            path.push(b);
            last = lines[j];
            pos = b;
        }
        paths.push(path);
    }
    paths
}

/// Orders lines for a skin that shows: always row after row in the same
/// direction, so every line leans on its neighbour from the same side and the
/// whole face catches the light alike. Around a hole it finishes one side,
/// comes back for the other and only then goes on past it. Rows closer than
/// `max_join` are joined into one zig-zag path; with 0 every line stays loose.
pub fn sweep(mut lines: Vec<Line>, spacing: i32, max_join: i32, start: Point) -> Vec<Vec<Point>> {
    lines.sort_by_key(|l| (l.set, l.row));
    let Some(longest) = lines
        .iter()
        .max_by_key(|l| crate::geom::dist2(l.a, l.b))
        .copied()
    else {
        return Vec::new();
    };
    let (dx, dy) = (
        f64::from(longest.b.x - longest.a.x),
        f64::from(longest.b.y - longest.a.y),
    );
    let len = dx.hypot(dy).max(1.0);
    let along = |p: Point| (f64::from(p.x) * dx + f64::from(p.y) * dy) / len;
    // A slanted edge moves on by about one spacing per row.
    let slack = f64::from(spacing);
    let spans: Vec<(f64, f64)> = lines
        .iter()
        .map(|l| (along(l.a) - slack, along(l.b) + slack))
        .collect();
    // Which lines of the next row lie against each line.
    let mut after: Vec<Vec<u32>> = vec![Vec::new(); lines.len()];
    let mut waits = vec![0_u32; lines.len()];
    let mut row = 0;
    while row < lines.len() {
        let key = |l: &Line| (l.set, l.row);
        let end = row + lines[row..].partition_point(|l| key(l) == key(&lines[row]));
        let next = (lines[row].set, lines[row].row + 1);
        let stop = end + lines[end..].partition_point(|l| key(l) == next);
        // Both rows run left to right.
        let mut first = end;
        for i in row..end {
            while first < stop && spans[first].1 < spans[i].0 {
                first += 1;
            }
            for j in first..stop {
                if spans[j].0 > spans[i].1 {
                    break;
                }
                after[i].push(j as u32);
                waits[j] += 1;
            }
        }
        row = end;
    }

    let mut ready: Vec<usize> = (0..lines.len()).filter(|&i| waits[i] == 0).collect();
    let max_join2 = i64::from(max_join) * i64::from(max_join);
    let nearest = |pos: Point, of: &[usize]| {
        of.iter()
            .enumerate()
            .flat_map(|(k, &i)| [(k, false, lines[i].a), (k, true, lines[i].b)])
            .map(|(k, rev, end)| (crate::geom::dist2(pos, end), k, rev))
            .min()
    };
    let mut paths: Vec<Vec<Point>> = Vec::new();
    let (mut pos, mut last) = (start, None::<usize>);
    while !ready.is_empty() {
        // On to the row above when it is free, else to the nearest free line.
        let above: Vec<usize> = last.map_or_else(Vec::new, |l: usize| {
            after[l]
                .iter()
                .map(|&j| j as usize)
                .filter(|&j| waits[j] == 0)
                .collect()
        });
        let (i, rev, joins) = match nearest(pos, &above) {
            Some((d, k, rev)) => (above[k], rev, d <= max_join2),
            None => {
                let (_, k, rev) = nearest(pos, &ready).expect("a line is ready");
                (ready[k], rev, false)
            }
        };
        ready.retain(|&r| r != i);
        for &j in &after[i] {
            waits[j as usize] -= 1;
            if waits[j as usize] == 0 {
                ready.push(j as usize);
            }
        }
        let (a, b) = oriented(&lines[i], rev);
        match paths.last_mut().filter(|_| joins) {
            Some(path) => path.extend([a, b]),
            None => paths.push(vec![a, b]),
        }
        pos = b;
        last = Some(i);
    }
    paths
}

fn oriented(l: &Line, reversed: bool) -> (Point, Point) {
    if reversed { (l.b, l.a) } else { (l.a, l.b) }
}

/// The closest unused line in the next or previous row of the same set.
fn neighbour(
    lines: &[Line],
    used: &[bool],
    last: &Line,
    pos: Point,
    max2: i64,
) -> Option<(usize, bool)> {
    let mut best: Option<(usize, bool, i64)> = None;
    for row in [last.row + 1, last.row - 1] {
        let key = (last.set, row);
        let from = lines.partition_point(|l| (l.set, l.row) < key);
        for (j, l) in lines[from..].iter().enumerate() {
            if (l.set, l.row) != key {
                break;
            }
            let j = from + j;
            if used[j] {
                continue;
            }
            for (rev, end) in [(false, l.a), (true, l.b)] {
                let d = crate::geom::dist2(pos, end);
                if d <= max2 && best.is_none_or(|b| d < b.2) {
                    best = Some((j, rev, d));
                }
            }
        }
    }
    best.map(|(j, rev, _)| (j, rev))
}

/// Buckets of line ends, to find the nearest line quickly.
struct Grid {
    cell: i64,
    min: (i64, i64),
    size: (i64, i64),
    buckets: Vec<Vec<u32>>,
}

impl Grid {
    fn new(lines: &[Line]) -> Self {
        let (mut lo, mut hi) = ((i64::MAX, i64::MAX), (i64::MIN, i64::MIN));
        for p in lines.iter().flat_map(|l| [l.a, l.b]) {
            lo = (lo.0.min(i64::from(p.x)), lo.1.min(i64::from(p.y)));
            hi = (hi.0.max(i64::from(p.x)), hi.1.max(i64::from(p.y)));
        }
        let span = (hi.0 - lo.0).max(hi.1 - lo.1).max(1);
        // About as many cells as line ends.
        let cells_per_side = ((lines.len() as f64).sqrt().ceil() as i64).clamp(1, 256);
        let cell = (span / cells_per_side).max(1000);
        let size = ((hi.0 - lo.0) / cell + 1, (hi.1 - lo.1) / cell + 1);
        let mut buckets = vec![Vec::new(); (size.0 * size.1) as usize];
        for (i, l) in lines.iter().enumerate() {
            for p in [l.a, l.b] {
                let (cx, cy) = (
                    (i64::from(p.x) - lo.0) / cell,
                    (i64::from(p.y) - lo.1) / cell,
                );
                let b = &mut buckets[(cy * size.0 + cx) as usize];
                if b.last() != Some(&(i as u32)) {
                    b.push(i as u32);
                }
            }
        }
        Self {
            cell,
            min: lo,
            size,
            buckets,
        }
    }

    /// Nearest unused line end to `p`; `true` when that end is `b`.
    fn nearest(&self, p: Point, lines: &[Line], used: &[bool]) -> (usize, bool) {
        let cx = ((i64::from(p.x) - self.min.0) / self.cell).clamp(0, self.size.0 - 1);
        let cy = ((i64::from(p.y) - self.min.1) / self.cell).clamp(0, self.size.1 - 1);
        let mut best: Option<(usize, bool, i64)> = None;
        let max_ring = self.size.0.max(self.size.1);
        for ring in 0..=max_ring {
            // Once a ring is farther than the best hit, nothing closer remains.
            if let Some(b) = best {
                let reach = (ring - 1).max(0) * self.cell;
                if reach * reach > b.2 {
                    break;
                }
            }
            for y in (cy - ring)..=(cy + ring) {
                for x in (cx - ring)..=(cx + ring) {
                    let on_edge = (y - cy).abs() == ring || (x - cx).abs() == ring;
                    if !on_edge || x < 0 || y < 0 || x >= self.size.0 || y >= self.size.1 {
                        continue;
                    }
                    for &i in &self.buckets[(y * self.size.0 + x) as usize] {
                        let i = i as usize;
                        if used[i] {
                            continue;
                        }
                        let l = &lines[i];
                        for (rev, end) in [(false, l.a), (true, l.b)] {
                            let d = crate::geom::dist2(p, end);
                            if best.is_none_or(|b| d < b.2) {
                                best = Some((i, rev, d));
                            }
                        }
                    }
                }
            }
        }
        let (i, rev, _) = best.unwrap_or_else(|| {
            let i = used
                .iter()
                .position(|u| !u)
                .expect("an unused line is left");
            (i, false, 0)
        });
        (i, rev)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geom::{point_mm, rect, to_units};

    #[test]
    fn fills_a_square_with_lines() {
        let sq = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let l = lines(&sq, 0.0, to_units(1.0), 0, 0);
        // Rows at y = 0 … 9 (y = 10 is on the open end of the range).
        assert_eq!(l.len(), 10);
        assert!(l.iter().all(|l| (l.b.x - l.a.x) == to_units(10.0)));
        let diag = lines(&sq, 45.0, to_units(1.0), 0, 0);
        assert!(diag.len() >= 13);
    }

    #[test]
    fn respects_holes() {
        let mut shape = rect(0.0, 0.0, 10.0, 10.0);
        let mut hole = rect(3.0, 3.0, 7.0, 7.0).remove(0);
        hole.reverse();
        shape.push(hole);
        let l = lines(&[shape], 0.0, to_units(1.0), 0, 0);
        // Rows 3–6 cross the hole and split in two.
        assert_eq!(l.len(), 14);
    }

    #[test]
    fn a_skin_grows_one_way_even_around_a_hole() {
        let mut shape = rect(0.0, 0.0, 10.0, 10.0);
        let mut hole = rect(3.0, 3.0, 7.0, 7.0).remove(0);
        hole.reverse();
        shape.push(hole);
        let s = to_units(0.5);
        for (angle, start) in [(0.0, 5.0), (45.0, 10.0), (30.0, 0.0)] {
            let all = lines(std::slice::from_ref(&shape), angle, s, 0, 0);
            let count = all.len();
            let loose = sweep(all.clone(), s, 0, point_mm(start, 5.0));
            assert_eq!(loose.len(), count);
            // Every line comes after those of the row below it touches.
            let place = |l: &Line| {
                loose
                    .iter()
                    .position(|p| (p[0], p[1]) == (l.a, l.b) || (p[0], p[1]) == (l.b, l.a))
                    .unwrap()
            };
            let (sin, cos) = f64::to_radians(angle).sin_cos();
            let x = |p: Point| f64::from(p.x) * cos + f64::from(p.y) * sin;
            for l in &all {
                for m in all.iter().filter(|m| m.row == l.row + 1) {
                    if x(m.a) < x(l.b) && x(l.a) < x(m.b) {
                        assert!(place(l) < place(m), "{angle}: {l:?} {m:?}");
                    }
                }
            }
            // Joined, only the way back round the hole breaks the path.
            assert!(sweep(all, s, 2 * s, point_mm(0.0, 0.0)).len() <= 4);
        }
    }

    #[test]
    fn joins_rows_into_a_zigzag() {
        let sq = vec![rect(0.0, 0.0, 10.0, 10.0)];
        let l = lines(&sq, 0.0, to_units(0.5), 0, 0);
        let paths = connect(l, to_units(1.0), point_mm(0.0, 0.0));
        assert_eq!(paths.len(), 1);
        assert_eq!(paths[0].len(), 40);
    }
}
