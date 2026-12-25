//! Shortens the way between lines that may print in any order.
//!
//! Going to the nearest line next is quick to work out but leaves lines
//! behind that need a long trip later. This takes such an order and improves
//! it: a stretch of it is turned round, or a line moved to where the head
//! passes by anyway, as long as that saves travel.

use crate::geom::Point;

/// Where a line starts and ends.
pub type Ends = (Point, Point);

/// Longest stretch turned or looked over at once, and rounds of looking.
/// They keep the time in check on layers with thousands of lines.
const REACH: usize = 120;
const ROUNDS: usize = 8;
/// Savings below this (µm) are rounding.
const WORTH: f32 = 20.0;

fn far((ax, ay): (f32, f32), (bx, by): (f32, f32)) -> f32 {
    (ax - bx).hypot(ay - by)
}

#[derive(Clone, Copy)]
struct Stop {
    line: u32,
    turned: bool,
    start: (f32, f32),
    end: (f32, f32),
}

impl Stop {
    fn turn(&mut self) {
        self.turned = !self.turned;
        std::mem::swap(&mut self.start, &mut self.end);
    }
}

/// The order to print `lines` in, each with whether it runs backwards, going
/// out from `from` and, when known, on to `to`. Never longer than the order
/// they come in.
pub fn shorten(lines: &[Ends], from: Option<Point>, to: Option<Point>) -> Vec<(usize, bool)> {
    let at = |p: Point| (p.x as f32, p.y as f32);
    let mut stops: Vec<Stop> = lines
        .iter()
        .enumerate()
        .map(|(i, &(a, b))| Stop {
            line: i as u32,
            turned: false,
            start: at(a),
            end: at(b),
        })
        .collect();
    let n = stops.len();
    let (from, to) = (from.map(at), to.map(at));
    // Length of the trip to the stop at `i` from wherever the head is.
    let into = |stops: &[Stop], i: usize, p: (f32, f32)| match i {
        0 => from.map_or(0.0, |f| far(f, p)),
        i => far(stops[i - 1].end, p),
    };
    let out = |stops: &[Stop], i: usize, p: (f32, f32)| match stops.get(i + 1) {
        Some(next) => far(p, next.start),
        None => to.map_or(0.0, |t| far(p, t)),
    };
    for _ in 0..ROUNDS {
        let mut better = false;
        for i in 0..n {
            // Turn the stretch i..=j round.
            let mut best = (-WORTH, i);
            let here = into(&stops, i, stops[i].start);
            for j in i..n.min(i + REACH) {
                let now = here + out(&stops, j, stops[j].end);
                let then = into(&stops, i, stops[j].end) + out(&stops, j, stops[i].start);
                if then - now < best.0 {
                    best = (then - now, j);
                }
            }
            if best.0 < -WORTH {
                let stretch = &mut stops[i..=best.1];
                stretch.reverse();
                stretch.iter_mut().for_each(Stop::turn);
                better = true;
            }
        }
        for i in 0..n {
            // Move the line at i in between two others, either way round.
            let s = stops[i];
            let gap = match (i.checked_sub(1).map(|k| stops[k].end).or(from), {
                stops.get(i + 1).map(|s| s.start).or(to)
            }) {
                (Some(a), Some(b)) => far(a, b),
                _ => 0.0,
            };
            let saved = into(&stops, i, s.start) + out(&stops, i, s.end) - gap;
            if saved <= WORTH {
                continue;
            }
            let mut best = (WORTH, None);
            for k in i.saturating_sub(REACH)..n.min(i + REACH) {
                // Between k and k + 1.
                if k == i || k + 1 == i {
                    continue;
                }
                let a = stops[k].end;
                let b = stops.get(k + 1).map(|s| s.start).or(to);
                for turned in [false, true] {
                    let (p, q) = if turned {
                        (s.end, s.start)
                    } else {
                        (s.start, s.end)
                    };
                    let added = far(a, p) + b.map_or(0.0, |b| far(q, b) - far(a, b));
                    if saved - added > best.0 {
                        best = (saved - added, Some((k, turned)));
                    }
                }
            }
            if let (_, Some((k, turned))) = best {
                if turned {
                    stops[i].turn();
                }
                if k > i {
                    stops[i..=k].rotate_left(1);
                } else {
                    stops[k + 1..=i].rotate_right(1);
                }
                better = true;
            }
        }
        if !better {
            break;
        }
    }
    stops.iter().map(|s| (s.line as usize, s.turned)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn length(lines: &[Ends], order: &[(usize, bool)], from: Point, to: Point) -> f64 {
        let mut at = from;
        let mut total = 0.0;
        for &(i, turned) in order {
            let (a, b) = lines[i];
            let (a, b) = if turned { (b, a) } else { (a, b) };
            total += (crate::geom::dist2(at, a) as f64).sqrt();
            at = b;
        }
        total + (crate::geom::dist2(at, to) as f64).sqrt()
    }

    #[test]
    fn a_line_left_behind_is_printed_on_the_way() {
        let p = Point::new;
        // The second comes last, though the head passes it.
        let lines = [
            (p(0, 0), p(1000, 0)),
            (p(4000, 0), p(5000, 0)),
            (p(6000, 0), p(7000, 0)),
            (p(3000, 0), p(2000, 0)),
        ];
        let order = shorten(&lines, Some(p(0, 0)), Some(p(8000, 0)));
        assert_eq!(order, [(0, false), (3, true), (1, false), (2, false)]);
    }

    #[test]
    fn every_line_prints_once_and_the_way_never_grows() {
        let mut seed = 7_u64;
        let mut next = || {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            (seed >> 40) as i32 % 100_000
        };
        let (from, to) = (Point::new(0, 0), Point::new(50_000, 0));
        for n in [0, 1, 2, 3, 40, 300] {
            let lines: Vec<Ends> = (0..n)
                .map(|_| (Point::new(next(), next()), Point::new(next(), next())))
                .collect();
            let plain: Vec<(usize, bool)> = (0..n).map(|i| (i, false)).collect();
            let order = shorten(&lines, Some(from), Some(to));
            let mut seen: Vec<usize> = order.iter().map(|o| o.0).collect();
            seen.sort_unstable();
            assert_eq!(seen, (0..n).collect::<Vec<_>>());
            let (old, new) = (
                length(&lines, &plain, from, to),
                length(&lines, &order, from, to),
            );
            assert!(new <= old + 1.0, "{new} vs {old}");
            assert!(n < 40 || new < old * 0.6, "{new} vs {old}");
        }
    }
}
