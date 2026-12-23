//! Turns the pictures of all positions into one answer.

use crate::calibration::{Calibration, View};
use crate::detect::{Comparison, compare, distance};
use crate::frame::Frame;
use serde::Serialize;

/// Side of the squares the plate is divided into, in mm.
const CELL_MM: f64 = 10.0;
/// Positions that have to see each square well.
const MIN_VIEWS: u8 = 2;
/// Above this many times the limit it is a part, not a doubt.
pub(crate) const PART_SCORE: f32 = 1.6;
/// A plate darker than this, on average, can't be checked.
const DARK_LUMA: f32 = 16.0;
/// Share of the difference between two positions that a picture has to keep.
const POSE_MARGIN: f32 = 0.35;

/// Pictures taken with the bed at one position, already joined into one.
#[derive(Debug, Clone)]
pub struct Shot {
    pub y_mm: f64,
    pub frame: Frame,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    /// Seen whole, from several positions, with nothing on it.
    Clear,
    Occupied,
    Uncertain,
}

/// Why the answer isn't "clear".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    PartFound,
    /// Something small or faint changed.
    FaintChange,
    TooDark,
    LightChanged,
    /// Part of the plate is out of the picture, in glare or in shadow.
    BlindSpot,
    /// The picture isn't of the position asked for: the bed didn't move, or
    /// the video is frozen.
    BedNotMoved,
    CameraMoved,
    MissingPicture,
}

/// Part of the plate, in mm from its front left corner.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlateArea {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub depth: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub status: Status,
    pub reasons: Vec<Reason>,
    /// Where the change is.
    pub area: Option<PlateArea>,
    /// Bed position, in mm, where the change shows best.
    pub best_pose_mm: Option<f64>,
    /// `area` in the picture of that position, as fractions of it.
    pub outline: Option<[[f64; 2]; 4]>,
    /// Strongest difference found: 1 is the limit.
    pub score: f32,
    /// Share of the plate seen well from enough positions, 0 to 1.
    pub coverage: f32,
    /// Ninths of the plate with some spot not seen well, as [row from the
    /// front, column from the left].
    pub unseen: Vec<[usize; 2]>,
}

struct Grid {
    cols: usize,
    rows: usize,
    views: Vec<u8>,
    score: Vec<f32>,
}

impl Grid {
    /// Counts the squares this picture sees well and keeps the largest
    /// difference in each.
    fn add(&mut self, view: &View<'_>, seen: &Comparison, (width, height): (usize, usize)) {
        for row in 0..self.rows {
            for col in 0..self.cols {
                let (x, y) = (col as f64 * CELL_MM, row as f64 * CELL_MM);
                let corners = [
                    (x, y),
                    (x + CELL_MM, y),
                    (x, y + CELL_MM),
                    (x + CELL_MM, y + CELL_MM),
                ]
                .map(|(x, y)| view.project(x, y));
                let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
                for corner in corners {
                    // Behind the camera counts as out of the picture.
                    let c = corner.unwrap_or([f64::INFINITY; 2]);
                    for axis in 0..2 {
                        lo[axis] = lo[axis].min(c[axis]);
                        hi[axis] = hi[axis].max(c[axis]);
                    }
                }
                let whole =
                    lo[0] >= 0.0 && lo[1] >= 0.0 && hi[0] <= width as f64 && hi[1] <= height as f64;
                let cell = row * self.cols + col;
                let columns = clip(lo[0], hi[0], width);
                let (mut pixels, mut blind) = (0u32, 0u32);
                for py in clip(lo[1], hi[1], height) {
                    for px in columns.clone() {
                        let i = py * width + px;
                        pixels += 1;
                        blind += u32::from(seen.blind[i]);
                        self.score[cell] = self.score[cell].max(seen.score[i]);
                    }
                }
                // Too few pixels and a small part wouldn't show.
                if whole && pixels >= 12 && blind * 5 <= pixels {
                    self.views[cell] += 1;
                }
            }
        }
    }

    fn coverage(&self) -> f32 {
        let seen = self.views.iter().filter(|v| **v >= MIN_VIEWS).count();
        seen as f32 / self.views.len() as f32
    }

    fn unseen(&self) -> Vec<[usize; 2]> {
        let mut ninths: Vec<[usize; 2]> = self
            .views
            .iter()
            .enumerate()
            .filter(|(_, v)| **v < MIN_VIEWS)
            .map(|(i, _)| [i / self.cols * 3 / self.rows, i % self.cols * 3 / self.cols])
            .collect();
        ninths.sort_unstable();
        ninths.dedup();
        ninths
    }

    fn area_above(&self, limit: f32) -> Option<PlateArea> {
        let hits = || {
            self.score
                .iter()
                .enumerate()
                .filter(move |(_, s)| **s >= limit)
                .map(|(i, _)| (i % self.cols, i / self.cols))
        };
        let (x0, x1) = (hits().map(|c| c.0).min()?, hits().map(|c| c.0).max()?);
        let (y0, y1) = (hits().map(|c| c.1).min()?, hits().map(|c| c.1).max()?);
        Some(PlateArea {
            x: x0 as f64 * CELL_MM,
            y: y0 as f64 * CELL_MM,
            width: (x1 - x0 + 1) as f64 * CELL_MM,
            depth: (y1 - y0 + 1) as f64 * CELL_MM,
        })
    }
}

fn clip(from: f64, to: f64, end: usize) -> std::ops::Range<usize> {
    if !(from.is_finite() && to.is_finite()) {
        return 0..0;
    }
    let from = from.floor().clamp(0.0, end as f64) as usize;
    let to = to.ceil().clamp(0.0, end as f64) as usize;
    from..to.max(from)
}

/// Compares the pictures with the calibration. Pictures of positions it
/// doesn't know are ignored; missing ones leave the answer uncertain.
pub fn judge(calibration: &Calibration, shots: &[Shot]) -> Report {
    let mut reasons = Vec::new();
    let mut add = |reason| {
        if !reasons.contains(&reason) {
            reasons.push(reason);
        }
    };
    let size = calibration.frame_size();
    let setup = calibration.setup();
    let cells = |mm: f64| (mm / CELL_MM).floor().max(1.0) as usize;
    let (cols, rows) = (cells(setup.width_mm), cells(setup.depth_mm));
    let mut grid = Grid {
        cols,
        rows,
        views: vec![0; cols * rows],
        score: vec![0.0; cols * rows],
    };
    let mut strongest: (f32, Option<f64>) = (0.0, None);
    let empty: Vec<Vec<f32>> = calibration.poses.iter().map(|p| p.empty.luma()).collect();

    for (index, pose) in calibration.poses.iter().enumerate() {
        // The last picture of a position is the one that counts.
        let shot = shots
            .iter()
            .rev()
            .find(|s| (s.y_mm - pose.y_mm).abs() < 0.01 && s.frame.size() == size);
        let (Some(shot), Some(view), Some(mask)) = (
            shot,
            calibration.view(pose.y_mm),
            calibration.mask(pose.y_mm),
        ) else {
            add(Reason::MissingPicture);
            continue;
        };
        let spread: Vec<f32> = pose.spread.iter().map(|v| f32::from(*v)).collect();
        let mut seen = compare(&shot.frame, &pose.empty, &mask, Some(&spread));
        for (blind, covered) in seen.blind.iter_mut().zip(&pose.covered) {
            *blind |= covered;
        }
        if seen.mean_luma < DARK_LUMA {
            add(Reason::TooDark);
            continue;
        }

        let now = shot.frame.luma();
        let elsewhere = calibration.poses.iter().enumerate().any(|(other, there)| {
            if other == index {
                return false;
            }
            let Some(area) = calibration.moving_area(pose.y_mm, there.y_mm) else {
                return true;
            };
            distance(&now, &empty[index], &area, size.0)
                + POSE_MARGIN * calibration.distances[index][other]
                > distance(&now, &empty[other], &area, size.0)
        });
        if elsewhere {
            add(Reason::BedNotMoved);
            continue;
        }
        if seen.shifted {
            add(Reason::CameraMoved);
        }
        if seen.light_changed {
            add(Reason::LightChanged);
        }
        let top = seen.score.iter().copied().fold(0.0, f32::max);
        if top > strongest.0 {
            strongest = (top, Some(pose.y_mm));
        }
        grid.add(&view, &seen, size);
    }

    let (score, best_pose_mm) = strongest;
    let coverage = grid.coverage();
    // With a picture missing or refused the coverage says nothing new.
    if reasons.is_empty() && coverage < 1.0 {
        reasons.push(Reason::BlindSpot);
    }
    let lights = [Reason::LightChanged, Reason::CameraMoved];
    let comparable = !reasons.iter().any(|r| lights.contains(r));
    let status = if score >= PART_SCORE && comparable {
        reasons.insert(0, Reason::PartFound);
        Status::Occupied
    } else if score >= 1.0 {
        reasons.insert(0, Reason::FaintChange);
        Status::Uncertain
    } else if reasons.is_empty() {
        Status::Clear
    } else {
        Status::Uncertain
    };
    let area = (score >= 1.0)
        .then(|| grid.area_above((score * 0.5).max(1.0)))
        .flatten();
    let best_pose_mm = best_pose_mm.filter(|_| score >= 1.0);
    let outline = area.zip(best_pose_mm).and_then(|(a, y_mm)| {
        let view = calibration.view(y_mm)?;
        let corner = |x: f64, y: f64| {
            let [u, v] = view.project(x, y)?;
            Some([u / size.0 as f64, v / size.1 as f64])
        };
        Some([
            corner(a.x, a.y)?,
            corner(a.x + a.width, a.y)?,
            corner(a.x + a.width, a.y + a.depth)?,
            corner(a.x, a.y + a.depth)?,
        ])
    });
    Report {
        status,
        reasons,
        area,
        best_pose_mm,
        outline,
        score,
        coverage,
        unseen: grid.unseen(),
    }
}
