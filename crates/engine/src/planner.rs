//! How long moves take on Marlin-like firmware: every axis has a speed, an
//! acceleration and a jerk (the jump in speed it takes at a corner) of its
//! own, and the head looks ahead to brake in time.

/// What the axes X, Y, Z and E can do.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// mm/s.
    pub speed: [f64; 4],
    /// mm/s².
    pub accel: [f64; 4],
    /// mm/s.
    pub jerk: [f64; 4],
    /// Cap of travel moves, mm/s².
    pub travel_accel: f64,
}

/// One straight move, ready to plan.
#[derive(Debug, Clone, Copy)]
pub struct Block {
    len: f64,
    /// Share of the move's speed that each axis takes.
    share: [f64; 4],
    speed: f64,
    accel: f64,
    /// Jerk of X and Y while it runs.
    jerk_xy: f64,
    /// Fastest it can start from, or end in, a standstill.
    safe: f64,
}

impl Limits {
    /// The move by `delta` (X, Y, Z, E); `None` when nothing moves. The
    /// extruder alone counts by its own length, like the firmware does.
    pub fn block(
        &self,
        delta: [f64; 4],
        speed: f64,
        accel: f64,
        jerk_xy: Option<f64>,
    ) -> Option<Block> {
        let [x, y, z, e] = delta;
        let mut len = (x * x + y * y + z * z).sqrt();
        if len < 1e-9 {
            len = e.abs();
        }
        if len < 1e-9 {
            return None;
        }
        let share = delta.map(|d| d / len);
        let (mut speed, mut accel) = (speed.max(1e-3), accel.max(1.0));
        for (k, s) in share.iter().enumerate() {
            let s = s.abs();
            if s > 1e-9 {
                speed = speed.min(self.speed[k] / s);
                accel = accel.min(self.accel[k] / s);
            }
        }
        let jerk_xy = jerk_xy.unwrap_or(f64::MAX);
        let mut block = Block {
            len,
            share,
            speed,
            accel,
            jerk_xy,
            safe: speed,
        };
        for (k, s) in share.iter().enumerate() {
            let jerk = self.jerk_of(k, &block);
            if s.abs() * block.safe > jerk {
                block.safe = jerk / s.abs();
            }
        }
        Some(block)
    }

    fn jerk_of(&self, axis: usize, block: &Block) -> f64 {
        if axis < 2 {
            self.jerk[axis].min(block.jerk_xy)
        } else {
            self.jerk[axis]
        }
    }

    /// Fastest way from one move into the next.
    fn corner(&self, a: &Block, b: &Block) -> f64 {
        let v = a.speed.min(b.speed);
        let mut factor = 1.0_f64;
        for k in 0..4 {
            let (out, into) = (a.share[k] * v * factor, b.share[k] * v * factor);
            // An axis that turns back stops in between.
            let jump = if out * into < 0.0 {
                out.abs().max(into.abs())
            } else {
                (out - into).abs()
            };
            let jerk = self.jerk_of(k, b);
            if jump > jerk {
                factor *= jerk / jump;
            }
        }
        // Stopping would be as quick.
        (v * factor).max(a.safe.min(b.safe))
    }

    /// Seconds for moves that flow into each other, from standstill to
    /// standstill.
    pub fn seconds(&self, run: &[Block]) -> f64 {
        let (Some(first), Some(last)) = (run.first(), run.last()) else {
            return 0.0;
        };
        let mut entry = Vec::with_capacity(run.len() + 1);
        entry.push(first.safe);
        entry.extend(run.windows(2).map(|w| self.corner(&w[0], &w[1])));
        entry.push(last.safe);
        // It must be able to brake to the next corner...
        for i in (0..run.len()).rev() {
            let b = &run[i];
            entry[i] = entry[i].min((entry[i + 1].powi(2) + 2.0 * b.accel * b.len).sqrt());
        }
        // ...and only gets as fast as the way there lets it.
        let mut total = 0.0;
        for (i, b) in run.iter().enumerate() {
            let from = entry[i];
            let to = entry[i + 1].min((from.powi(2) + 2.0 * b.accel * b.len).sqrt());
            entry[i + 1] = to;
            let ends = from * from + to * to;
            let top = b
                .speed
                .min((b.accel * b.len + ends / 2.0).sqrt())
                .max(from)
                .max(to);
            let ramps = (2.0 * top * top - ends) / (2.0 * b.accel);
            total += (2.0 * top - from - to) / b.accel + (b.len - ramps).max(0.0) / top;
        }
        total
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A Bambu Lab A1.
    const A1: Limits = Limits {
        speed: [500.0, 500.0, 30.0, 30.0],
        accel: [12000.0, 12000.0, 1500.0, 5000.0],
        jerk: [9.0, 9.0, 3.0, 3.0],
        travel_accel: 9000.0,
    };

    fn go(x: f64, y: f64, speed: f64) -> Block {
        A1.block([x, y, 0.0, 0.0], speed, 5000.0, None)
            .expect("moves")
    }

    #[test]
    fn a_long_move_takes_its_length_over_its_speed_and_the_ramps() {
        let t = A1.seconds(&[go(100.0, 0.0, 200.0)]);
        // Two ramps between 9 and 200 mm/s, then steady.
        let ramp = 191.0 / 5000.0;
        let steady = (100.0 - 2.0 * ramp * 104.5) / 200.0;
        assert!((t - (2.0 * ramp + steady)).abs() < 1e-9, "{t}");
    }

    #[test]
    fn a_curve_in_small_steps_costs_no_more_than_the_straight_line() {
        let n = 200;
        let curve: Vec<Block> = (0..n)
            .map(|i| {
                let a = f64::from(i) * std::f64::consts::TAU / f64::from(n);
                go(a.cos() * 0.5, a.sin() * 0.5, 100.0)
            })
            .collect();
        let straight = A1.seconds(&[go(100.0, 0.0, 100.0)]);
        assert!((A1.seconds(&curve) - straight).abs() < 0.02);
    }

    #[test]
    fn a_sharp_corner_brakes_and_the_axes_keep_their_limits() {
        let corner = A1.seconds(&[go(20.0, 0.0, 200.0), go(0.0, 20.0, 200.0)]);
        let straight = A1.seconds(&[go(40.0, 0.0, 200.0)]);
        assert!(corner > straight + 0.03, "{corner} vs {straight}");
        assert_eq!(go(10.0, 0.0, 700.0).speed, 500.0);
        let up = A1.block([0.0, 0.0, 0.4, 0.0], 700.0, 9000.0, None);
        assert_eq!(up.map(|b| (b.speed, b.accel)), Some((30.0, 1500.0)));
    }
}
