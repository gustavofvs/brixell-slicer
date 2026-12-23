//! What the empty plate looks like at each position of the bed.

use crate::detect::{compare, covered, distance, resize};
use crate::frame::Frame;
use crate::geometry::{Homography, fill};
use crate::judge::{PART_SCORE, Reason, Shot, Status, judge};
use serde::{Deserialize, Serialize};
use thiserror::Error;

const MAGIC: &[u8; 8] = b"BRXBED01";
/// Fewer positions can't tell a glare from a part.
const MIN_POSES: usize = 3;
const MAX_POSES: usize = 8;
/// Share of the plate the camera has to see.
const MIN_COVERAGE: f32 = 0.5;
/// Two positions have to look at least this different, in grey levels.
const MIN_POSE_DISTANCE: f32 = 1.2;

/// Where the plate is in the picture, as the person marked it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlateSetup {
    pub width_mm: f64,
    pub depth_mm: f64,
    /// Corners as fractions of the picture: front left, front right, back
    /// right, back left of the plate.
    pub corners: [[f64; 2]; 4],
    /// Bed position, in mm, of the picture where they were marked.
    pub marked_at_mm: f64,
    /// The bed moves the other way when Y grows.
    #[serde(default)]
    pub reversed: bool,
}

impl PlateSetup {
    fn homography(&self, width: usize, height: usize) -> Option<Homography> {
        if !(50.0..=1000.0).contains(&self.width_mm) || !(50.0..=1000.0).contains(&self.depth_mm) {
            return None;
        }
        let corners = self
            .corners
            .map(|[x, y]| [x * width as f64, y * height as f64]);
        if corners.iter().flatten().any(|v| !v.is_finite()) {
            return None;
        }
        Homography::from_corners(self.width_mm, self.depth_mm, corners)
    }

    /// Corners of the plate, as fractions of the picture, with the bed at `y_mm`.
    pub fn corners_at(&self, y_mm: f64) -> Option<[[f64; 2]; 4]> {
        // The size only scales the answer back.
        let view = View::new(self, y_mm, 1000, 1000)?;
        Some(view.corners()?.map(|[x, y]| [x / 1000.0, y / 1000.0]))
    }
}

/// The plate as seen with the bed at one position.
pub(crate) struct View<'a> {
    setup: &'a PlateSetup,
    map: Homography,
    offset: f64,
}

impl<'a> View<'a> {
    fn new(setup: &'a PlateSetup, y_mm: f64, width: usize, height: usize) -> Option<Self> {
        // The nozzle reaches larger Y when the bed comes forward.
        let forward = if setup.reversed { -1.0 } else { 1.0 };
        Some(Self {
            setup,
            map: setup.homography(width, height)?,
            offset: -forward * (y_mm - setup.marked_at_mm),
        })
    }

    pub(crate) fn project(&self, x: f64, y: f64) -> Option<[f64; 2]> {
        self.map.project(x, y + self.offset)
    }

    fn corners(&self) -> Option<[[f64; 2]; 4]> {
        let (w, d) = (self.setup.width_mm, self.setup.depth_mm);
        Some([
            self.project(0.0, 0.0)?,
            self.project(w, 0.0)?,
            self.project(w, d)?,
            self.project(0.0, d)?,
        ])
    }
}

pub(crate) struct Pose {
    pub y_mm: f64,
    pub empty: Frame,
    /// Difference between two pictures of the empty plate, pixel by pixel.
    pub spread: Vec<u8>,
    /// Where something that doesn't move hides the plate.
    pub covered: Vec<bool>,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CalibrationError {
    #[error("not enough positions, or they don't match between the two rounds")]
    Poses,
    #[error("the marked corners don't form a plate")]
    Corners,
    #[error("the pictures of different positions look the same: the bed didn't move")]
    NoMotion,
    /// The second round, also of the empty plate, didn't pass.
    #[error("the empty plate can't be confirmed: {0:?}")]
    NotRepeatable(Vec<Reason>),
    #[error("the saved calibration can't be read")]
    Damaged,
}

/// The empty plate at each position, from two rounds of pictures.
pub struct Calibration {
    pub(crate) setup: PlateSetup,
    pub(crate) poses: Vec<Pose>,
    /// How different each pair of positions looks.
    pub(crate) distances: Vec<Vec<f32>>,
}

#[derive(Serialize, Deserialize)]
struct Header {
    setup: PlateSetup,
    width: usize,
    height: usize,
    poses: Vec<f64>,
}

impl Calibration {
    /// Learns from the first round and tests itself on the second.
    pub fn new(
        setup: PlateSetup,
        first: Vec<Shot>,
        second: &[Shot],
    ) -> Result<Self, CalibrationError> {
        let count = first.len();
        let size = first.first().ok_or(CalibrationError::Poses)?.frame.size();
        let same = |a: &Shot, b: &Shot| (a.y_mm - b.y_mm).abs() < 0.01;
        if !(MIN_POSES..=MAX_POSES).contains(&count)
            || second.len() != count
            || !first.iter().zip(second).all(|(a, b)| same(a, b))
            || first.iter().chain(second).any(|s| s.frame.size() != size)
            || first
                .iter()
                .enumerate()
                .any(|(i, a)| first[..i].iter().any(|b| same(a, b)))
        {
            return Err(CalibrationError::Poses);
        }
        let mut poses = Vec::with_capacity(count);
        for (shot, again) in first.into_iter().zip(second) {
            let mask = plate_mask(&setup, shot.y_mm, size).ok_or(CalibrationError::Corners)?;
            let change = compare(&again.frame, &shot.frame, &mask, None);
            if change.score.iter().any(|s| *s >= PART_SCORE) {
                return Err(CalibrationError::NotRepeatable(vec![Reason::PartFound]));
            }
            let spread = change
                .residual
                .iter()
                .map(|r| r.round().clamp(0.0, 255.0) as u8)
                .collect();
            poses.push(Pose {
                y_mm: shot.y_mm,
                empty: shot.frame,
                spread,
                covered: vec![],
            });
        }
        let calibration = Self::assemble(setup, poses)?;
        let report = judge(&calibration, second);
        // A plate the camera only partly sees is still worth checking: every
        // answer says which part to look at, and none of them is "clear".
        let partly = report.reasons == [Reason::BlindSpot] && report.coverage >= MIN_COVERAGE;
        if report.status != Status::Clear && !partly {
            return Err(CalibrationError::NotRepeatable(report.reasons));
        }
        Ok(calibration)
    }

    fn assemble(setup: PlateSetup, mut poses: Vec<Pose>) -> Result<Self, CalibrationError> {
        let lumas: Vec<Vec<f32>> = poses.iter().map(|p| p.empty.luma()).collect();
        let mut distances = vec![vec![0.0; poses.len()]; poses.len()];
        for (i, pose) in poses.iter().enumerate() {
            let size = pose.empty.size();
            for j in 0..poses.len() {
                if i != j {
                    let area = moving_area(&setup, pose.y_mm, poses[j].y_mm, size)
                        .ok_or(CalibrationError::Corners)?;
                    distances[i][j] = distance(&lumas[i], &lumas[j], &area, size.0);
                    if distances[i][j] < MIN_POSE_DISTANCE {
                        return Err(CalibrationError::NoMotion);
                    }
                }
            }
        }
        let plates = poses
            .iter()
            .map(|p| plate_mask(&setup, p.y_mm, p.empty.size()))
            .collect::<Option<Vec<_>>>()
            .ok_or(CalibrationError::Corners)?;
        let width = poses.first().map_or(1, |p| p.empty.size().0);
        for (pose, hidden) in poses.iter_mut().zip(covered(&lumas, &plates, width)) {
            pose.covered = hidden;
        }
        Ok(Self {
            setup,
            poses,
            distances,
        })
    }

    pub fn setup(&self) -> &PlateSetup {
        &self.setup
    }

    /// Bed positions to photograph, in mm.
    pub fn positions(&self) -> Vec<f64> {
        self.poses.iter().map(|p| p.y_mm).collect()
    }

    /// Size of the pictures it compares with.
    pub fn frame_size(&self) -> (usize, usize) {
        self.poses[0].empty.size()
    }

    pub(crate) fn view(&self, y_mm: f64) -> Option<View<'_>> {
        let (w, h) = self.frame_size();
        View::new(&self.setup, y_mm, w, h)
    }

    /// Where the picture changes when the bed goes from one position to the other.
    pub(crate) fn moving_area(&self, from_mm: f64, to_mm: f64) -> Option<Vec<bool>> {
        moving_area(&self.setup, from_mm, to_mm, self.frame_size())
    }

    pub(crate) fn mask(&self, y_mm: f64) -> Option<Vec<bool>> {
        plate_mask(&self.setup, y_mm, self.frame_size())
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        let (width, height) = self.frame_size();
        let header = serde_json::to_vec(&Header {
            setup: self.setup.clone(),
            width,
            height,
            poses: self.positions(),
        })
        .unwrap_or_default();
        let mut out = MAGIC.to_vec();
        out.extend((header.len() as u32).to_le_bytes());
        out.extend(header);
        for pose in &self.poses {
            out.extend(&pose.empty.rgb);
            out.extend(&pose.spread);
        }
        out
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, CalibrationError> {
        let damaged = CalibrationError::Damaged;
        let rest = bytes.strip_prefix(MAGIC).ok_or(damaged)?;
        let (len, rest) = rest
            .split_first_chunk::<4>()
            .ok_or(CalibrationError::Damaged)?;
        let len = u32::from_le_bytes(*len) as usize;
        let (header, mut pixels) = rest
            .split_at_checked(len)
            .ok_or(CalibrationError::Damaged)?;
        let header: Header =
            serde_json::from_slice(header).map_err(|_| CalibrationError::Damaged)?;
        if !(MIN_POSES..=MAX_POSES).contains(&header.poses.len()) {
            return Err(CalibrationError::Damaged);
        }
        // An absurd size is refused by the frame before it is multiplied out.
        let area = header.width.saturating_mul(header.height);
        let mut poses = Vec::with_capacity(header.poses.len());
        for y_mm in header.poses {
            let (rgb, rest) = pixels
                .split_at_checked(area.saturating_mul(3))
                .ok_or(CalibrationError::Damaged)?;
            let (spread, rest) = rest
                .split_at_checked(area)
                .ok_or(CalibrationError::Damaged)?;
            pixels = rest;
            poses.push(Pose {
                y_mm,
                empty: Frame::from_rgb(header.width, header.height, rgb.to_vec())
                    .map_err(|_| CalibrationError::Damaged)?,
                spread: spread.to_vec(),
                covered: vec![],
            });
        }
        if !pixels.is_empty()
            || header
                .setup
                .homography(header.width, header.height)
                .is_none()
        {
            return Err(CalibrationError::Damaged);
        }
        Self::assemble(header.setup, poses).map_err(|_| CalibrationError::Damaged)
    }
}

fn plate_mask(setup: &PlateSetup, y_mm: f64, (width, height): (usize, usize)) -> Option<Vec<bool>> {
    let corners = View::new(setup, y_mm, width, height)?.corners()?;
    Some(fill(&corners, width, height))
}

/// The plate and its rim at both positions. The still room around it would
/// only dilute the difference.
fn moving_area(
    setup: &PlateSetup,
    from_mm: f64,
    to_mm: f64,
    size: (usize, usize),
) -> Option<Vec<bool>> {
    let from = plate_mask(setup, from_mm, size)?;
    let to = plate_mask(setup, to_mm, size)?;
    let both: Vec<bool> = from.iter().zip(&to).map(|(a, b)| *a || *b).collect();
    Some(resize(&both, size.0, 10, true))
}
