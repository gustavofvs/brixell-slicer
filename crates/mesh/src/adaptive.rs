//! Adaptive layer height: thin layers where the surface is close to flat
//! (where thick layers would show as steps), thick ones where the walls are
//! steep. The same idea as Orca's "adaptive" button, written here: the step
//! a layer of height `h` leaves on a surface whose normal points `nz` up is
//! about `h · |nz|`, so each height keeps that step under a limit.

use crate::Mesh;

/// (z, layer height) points from the bottom of `mesh` to its top. `quality`
/// goes from 0 (fastest: big steps allowed) to 1 (finest).
pub fn adaptive_layers(mesh: &Mesh, min_h: f64, max_h: f64, quality: f64) -> Vec<(f64, f64)> {
    let Some(b) = mesh.bounds() else {
        return Vec::new();
    };
    let (bottom, top) = (f64::from(b.min.z), f64::from(b.max.z));
    if top - bottom <= 0.0 || min_h <= 0.0 || max_h < min_h {
        return Vec::new();
    }
    let q = quality.clamp(0.0, 1.0);
    // Largest step allowed on a surface: half the layer it would get flat.
    let cusp = 0.5 * (max_h + (min_h - max_h) * q);
    // The height each thin slice of the part asks for.
    let bin = (min_h / 2.0).max(0.01);
    let n = ((top - bottom) / bin).ceil() as usize + 1;
    let mut want = vec![max_h; n];
    for t in &mesh.triangles {
        let [a, bb, c] = t.map(|i| mesh.vertices[i as usize]);
        let u = bb - a;
        let v = c - a;
        let normal = u.cross(v);
        let len = normal.length();
        if len <= 0.0 {
            continue;
        }
        let nz = f64::from((normal.z / len).abs());
        // Vertical walls show no steps.
        if nz < 0.05 {
            continue;
        }
        let h = if nz > 0.999 {
            // A flat face: the layer under it only has to end on it.
            max_h
        } else {
            (cusp / nz).clamp(min_h, max_h)
        };
        let lo = f64::from(a.z.min(bb.z).min(c.z));
        let hi = f64::from(a.z.max(bb.z).max(c.z));
        let i0 = (((lo - bottom) / bin).floor() as usize).min(n - 1);
        let i1 = (((hi - bottom) / bin).ceil() as usize).min(n - 1);
        for w in &mut want[i0..=i1] {
            if h < *w {
                *w = h;
            }
        }
    }
    // Walk up: each layer takes the smallest height asked for anywhere it covers.
    let mut out = Vec::new();
    let mut z = bottom;
    while z < top {
        let mut h = max_h;
        loop {
            let i0 = ((z - bottom) / bin) as usize;
            let i1 = (((z + h - bottom) / bin).ceil() as usize).min(n - 1);
            let need = want[i0.min(n - 1)..=i1]
                .iter()
                .copied()
                .fold(max_h, f64::min);
            if need >= h - 1e-9 || h <= min_h {
                break;
            }
            h = need.max(min_h);
        }
        out.push((z - bottom, h));
        z += h;
    }
    out.push((top - bottom, out.last().map_or(max_h, |p| p.1)));
    smooth(&out, min_h, max_h, 2)
}

/// Evens out jumps between neighbouring layers (Orca's "smooth"):
/// `radius` points on each side are averaged, keeping the thinnest when one
/// is much thinner, so fine detail is not lost.
pub fn smooth(profile: &[(f64, f64)], min_h: f64, max_h: f64, radius: usize) -> Vec<(f64, f64)> {
    let n = profile.len();
    (0..n)
        .map(|i| {
            let from = i.saturating_sub(radius);
            let to = (i + radius).min(n - 1);
            let hs: Vec<f64> = profile[from..=to].iter().map(|p| p.1).collect();
            let mean = hs.iter().sum::<f64>() / hs.len() as f64;
            let h = mean.min(profile[i].1 * 1.5);
            (profile[i].0, h.clamp(min_h, max_h))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Vec3;

    /// A cone: its sloped side needs thinner layers near the flat end.
    fn cone(h: f32) -> Mesh {
        let mut vertices = vec![Vec3::new(0.0, 0.0, 0.0), Vec3::new(0.0, 0.0, h)];
        let n = 48u32;
        for i in 0..n {
            let a = i as f32 / n as f32 * std::f32::consts::TAU;
            vertices.push(Vec3::new(20.0 * a.cos(), 20.0 * a.sin(), 0.0));
        }
        let mut triangles = Vec::new();
        for i in 0..n {
            let (p, q) = (2 + i, 2 + (i + 1) % n);
            triangles.push([0, q, p]);
            triangles.push([1, p, q]);
        }
        Mesh {
            vertices,
            triangles,
        }
    }

    #[test]
    fn flat_slopes_get_thin_layers_and_steep_walls_thick_ones() {
        // A low cone (about 14° slope) is almost flat: thin layers.
        let low = adaptive_layers(&cone(5.0), 0.08, 0.28, 0.5);
        let avg = |p: &[(f64, f64)]| p.iter().map(|x| x.1).sum::<f64>() / p.len() as f64;
        // A tall cone (about 79°) is steep: thick layers.
        let tall = adaptive_layers(&cone(100.0), 0.08, 0.28, 0.5);
        assert!(avg(&low) < 0.12, "{}", avg(&low));
        assert!(avg(&tall) > 0.25, "{}", avg(&tall));
        assert!((tall.last().unwrap().0 - 100.0).abs() < 1e-3);
        // Finer quality never asks for thicker layers.
        let fine = adaptive_layers(&cone(5.0), 0.08, 0.28, 1.0);
        assert!(avg(&fine) <= avg(&low));
    }
}
