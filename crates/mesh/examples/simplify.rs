//! `cargo run --release -p brixell-mesh --example simplify -- model.stl 0.25`
//! simplifies a model to a share of its triangles and reports the time.
fn main() {
    let mut args = std::env::args().skip(1);
    let path = args.next().expect("model path");
    let share: f64 = args.next().and_then(|s| s.parse().ok()).unwrap_or(0.5);
    let objects = brixell_mesh::load(std::path::Path::new(&path)).expect("load");
    for o in objects {
        let (welded, _) = brixell_mesh::repair_mesh(&o.mesh);
        let start = std::time::Instant::now();
        let target = (welded.triangles.len() as f64 * share) as usize;
        let out = brixell_mesh::simplify(&welded, target);
        let (a, b) = (welded.report(), out.report());
        println!(
            "{}: {} -> {} triangles in {:.0} ms, volume {:.0} -> {:.0} mm³",
            o.name,
            welded.triangles.len(),
            out.triangles.len(),
            start.elapsed().as_secs_f64() * 1000.0,
            a.volume_mm3,
            b.volume_mm3
        );
    }
}
