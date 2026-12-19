//! STL reader. Binary STL is the common case; ASCII STL is still around.

use crate::LoadError;
use crate::geometry::Vec3;
use crate::mesh::{Mesh, MeshBuilder};

const HEADER_LEN: usize = 80;
const TRIANGLE_LEN: usize = 50;

pub fn parse(bytes: &[u8]) -> Result<Mesh, LoadError> {
    if is_binary(bytes) {
        parse_binary(bytes)
    } else {
        parse_ascii(bytes)
    }
}

/// Binary files often start with "solid" too, so the reliable test is
/// whether the size matches the triangle count in the header.
fn is_binary(bytes: &[u8]) -> bool {
    if bytes.len() < HEADER_LEN + 4 {
        return false;
    }
    let count = u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as usize;
    count
        .checked_mul(TRIANGLE_LEN)
        .and_then(|n| n.checked_add(HEADER_LEN + 4))
        == Some(bytes.len())
        || !bytes.trim_ascii_start().starts_with(b"solid")
}

fn parse_binary(bytes: &[u8]) -> Result<Mesh, LoadError> {
    if bytes.len() < HEADER_LEN + 4 {
        return Err(LoadError::Stl("file too short".into()));
    }
    let count = u32::from_le_bytes([bytes[80], bytes[81], bytes[82], bytes[83]]) as usize;
    let body = &bytes[HEADER_LEN + 4..];
    if body.len() < count.saturating_mul(TRIANGLE_LEN) {
        return Err(LoadError::Stl(format!(
            "header says {count} triangles but the file is cut short"
        )));
    }

    let mut builder = MeshBuilder::with_capacity(count);
    for chunk in body.as_chunks::<TRIANGLE_LEN>().0.iter().take(count) {
        // Skip the 12-byte normal; we compute our own from the winding.
        let v = |o: usize| {
            let f =
                |i: usize| f32::from_le_bytes(chunk[o + i..o + i + 4].try_into().expect("4 bytes"));
            Vec3::new(f(0), f(4), f(8))
        };
        let (a, b, c) = (v(12), v(24), v(36));
        if !(a.is_finite() && b.is_finite() && c.is_finite()) {
            return Err(LoadError::Stl("triangle with invalid coordinates".into()));
        }
        builder.triangle(a, b, c);
    }
    Ok(builder.finish())
}

fn parse_ascii(bytes: &[u8]) -> Result<Mesh, LoadError> {
    let text =
        std::str::from_utf8(bytes).map_err(|_| LoadError::Stl("not a valid text STL".into()))?;
    let mut builder = MeshBuilder::default();
    let mut corners: Vec<Vec3> = Vec::with_capacity(3);

    for (line_no, line) in text.lines().enumerate() {
        let mut words = line.split_ascii_whitespace();
        match words.next() {
            Some("vertex") => {
                let coords: Result<Vec<f32>, _> = words.map(str::parse::<f32>).collect();
                match coords.as_deref() {
                    Ok([x, y, z]) if x.is_finite() && y.is_finite() && z.is_finite() => {
                        corners.push(Vec3::new(*x, *y, *z));
                    }
                    _ => {
                        return Err(LoadError::Stl(format!(
                            "bad vertex on line {}",
                            line_no + 1
                        )));
                    }
                }
            }
            Some("endloop") => {
                if corners.len() != 3 {
                    return Err(LoadError::Stl(format!(
                        "facet with {} corners on line {}",
                        corners.len(),
                        line_no + 1
                    )));
                }
                builder.triangle(corners[0], corners[1], corners[2]);
                corners.clear();
            }
            _ => {}
        }
    }
    Ok(builder.finish())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh::tests::cube;
    use approx::assert_relative_eq;

    pub fn to_binary(mesh: &Mesh, header: &[u8]) -> Vec<u8> {
        let mut out = vec![0u8; HEADER_LEN];
        out[..header.len()].copy_from_slice(header);
        out.extend_from_slice(&(mesh.triangles.len() as u32).to_le_bytes());
        for i in 0..mesh.triangles.len() {
            out.extend_from_slice(&[0u8; 12]);
            for v in mesh.triangle(i) {
                for f in [v.x, v.y, v.z] {
                    out.extend_from_slice(&f.to_le_bytes());
                }
            }
            out.extend_from_slice(&[0u8; 2]);
        }
        out
    }

    fn to_ascii(mesh: &Mesh) -> String {
        let mut s = String::from("solid cube\n");
        for i in 0..mesh.triangles.len() {
            s.push_str("  facet normal 0 0 0\n    outer loop\n");
            for v in mesh.triangle(i) {
                s.push_str(&format!("      vertex {} {} {}\n", v.x, v.y, v.z));
            }
            s.push_str("    endloop\n  endfacet\n");
        }
        s.push_str("endsolid cube\n");
        s
    }

    #[test]
    fn reads_binary_even_when_header_says_solid() {
        let bytes = to_binary(&cube(20.0), b"solid exported by some CAD");
        let mesh = parse(&bytes).unwrap();
        let r = mesh.report();
        assert_eq!(r.triangle_count, 12);
        assert_eq!(r.vertex_count, 8);
        assert!(r.is_watertight);
        assert_relative_eq!(r.volume_mm3, 8000.0, epsilon = 1e-3);
    }

    #[test]
    fn reads_ascii() {
        let mesh = parse(to_ascii(&cube(10.0)).as_bytes()).unwrap();
        let r = mesh.report();
        assert!(r.is_watertight);
        assert_relative_eq!(r.volume_mm3, 1000.0, epsilon = 1e-3);
    }

    #[test]
    fn rejects_truncated_binary() {
        let mut bytes = to_binary(&cube(10.0), b"");
        bytes.truncate(bytes.len() - 10);
        assert!(matches!(parse(&bytes), Err(LoadError::Stl(_))));
    }

    #[test]
    fn rejects_bad_ascii_vertex() {
        let text =
            "solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0\nendloop\nendfacet\nendsolid x\n";
        assert!(matches!(parse(text.as_bytes()), Err(LoadError::Stl(_))));
    }
}

/// Writes a binary STL. Normals are computed from the winding.
pub fn write_binary<W: std::io::Write>(mesh: &Mesh, mut out: W) -> std::io::Result<()> {
    let count = u32::try_from(mesh.triangles.len()).map_err(|_| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "too many triangles for STL",
        )
    })?;
    let mut header = [0u8; HEADER_LEN];
    let tag = b"binary STL";
    header[..tag.len()].copy_from_slice(tag);
    out.write_all(&header)?;
    out.write_all(&count.to_le_bytes())?;
    let mut buf = Vec::with_capacity(TRIANGLE_LEN);
    for i in 0..mesh.triangles.len() {
        let [a, b, c] = mesh.triangle(i);
        let n = (b - a).cross(c - a);
        let len = n.length();
        let n = if len > 0.0 { n * (1.0 / len) } else { n };
        buf.clear();
        for v in [n, a, b, c] {
            for f in [v.x, v.y, v.z] {
                buf.extend_from_slice(&f.to_le_bytes());
            }
        }
        buf.extend_from_slice(&[0, 0]);
        out.write_all(&buf)?;
    }
    Ok(())
}

#[cfg(test)]
mod write_tests {
    use super::*;
    use crate::mesh::tests::cube;

    #[test]
    fn round_trips_through_binary() {
        let mut bytes = Vec::new();
        write_binary(&cube(7.0), &mut bytes).unwrap();
        let back = parse(&bytes).unwrap().report();
        assert_eq!(back.triangle_count, 12);
        assert!(back.is_watertight);
        assert!((back.volume_mm3 - 343.0).abs() < 1e-3);
    }
}
