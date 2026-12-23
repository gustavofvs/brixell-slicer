//! Pictures and the per-pixel signals compared between them.

use thiserror::Error;

/// Smallest and largest picture sides accepted.
const SIDES: std::ops::RangeInclusive<usize> = 64..=1920;
/// Most pictures of one burst.
const MAX_BURST: usize = 15;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum FrameError {
    #[error("the picture has an unsupported size")]
    Size,
    #[error("the pictures don't match their stated size")]
    Length,
}

/// One RGB picture.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Frame {
    pub(crate) width: usize,
    pub(crate) height: usize,
    pub(crate) rgb: Vec<u8>,
}

impl Frame {
    pub fn from_rgb(width: usize, height: usize, rgb: Vec<u8>) -> Result<Self, FrameError> {
        if !SIDES.contains(&width) || !SIDES.contains(&height) {
            return Err(FrameError::Size);
        }
        if rgb.len() != width * height * 3 {
            return Err(FrameError::Length);
        }
        Ok(Self { width, height, rgb })
    }

    /// Joins RGBA pictures taken one after the other into one, by the median
    /// of each pixel: video glitches and sensor noise go away.
    pub fn from_rgba_burst(width: usize, height: usize, burst: &[u8]) -> Result<Self, FrameError> {
        if !SIDES.contains(&width) || !SIDES.contains(&height) {
            return Err(FrameError::Size);
        }
        let size = width * height * 4;
        let count = burst.len() / size;
        if count == 0 || count > MAX_BURST || !burst.len().is_multiple_of(size) {
            return Err(FrameError::Length);
        }
        let mut rgb = Vec::with_capacity(width * height * 3);
        let mut values = [0u8; MAX_BURST];
        for pixel in 0..width * height {
            for channel in 0..3 {
                for (n, value) in values[..count].iter_mut().enumerate() {
                    *value = burst[n * size + pixel * 4 + channel];
                }
                values[..count].sort_unstable();
                rgb.push(values[count / 2]);
            }
        }
        Ok(Self { width, height, rgb })
    }

    pub fn size(&self) -> (usize, usize) {
        (self.width, self.height)
    }

    pub fn rgb(&self) -> &[u8] {
        &self.rgb
    }

    pub(crate) fn luma(&self) -> Vec<f32> {
        let (pixels, _) = self.rgb.as_chunks::<3>();
        pixels.iter().map(|p| luma(rgb_of(p))).collect()
    }
}

pub(crate) fn rgb_of(p: &[u8]) -> [f32; 3] {
    [f32::from(p[0]), f32::from(p[1]), f32::from(p[2])]
}

pub(crate) fn luma([r, g, b]: [f32; 3]) -> f32 {
    0.299 * r + 0.587 * g + 0.114 * b
}

/// Brightness, two colour differences and edge strength of a picture.
pub(crate) struct Signals {
    pub planes: [Vec<f32>; 4],
}

impl Signals {
    pub(crate) fn new(rgb: impl Iterator<Item = [f32; 3]>, width: usize, height: usize) -> Self {
        let n = width * height;
        let mut l = Vec::with_capacity(n);
        let mut rg = Vec::with_capacity(n);
        let mut bg = Vec::with_capacity(n);
        for p in rgb {
            l.push(luma(p));
            rg.push(p[0] - p[1]);
            bg.push(p[2] - p[1]);
        }
        let mut edges = vec![0.0; n];
        for y in 1..height - 1 {
            for x in 1..width - 1 {
                let i = y * width + x;
                edges[i] =
                    ((l[i + 1] - l[i - 1]).abs() + (l[i + width] - l[i - width]).abs()) * 0.5;
            }
        }
        Self {
            planes: [l, rg, bg, edges],
        }
    }
}
