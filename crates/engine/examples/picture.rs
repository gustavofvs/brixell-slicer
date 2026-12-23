//! Draws the pictures the app shows for a sliced G-code:
//! `cargo run --release -p brixell-engine --example picture -- file.gcode out '#ff8800'`
//! writes `out-whole.png` and `out-closeup.png` and says how long it took.

fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [gcode, out, colors @ ..] = args.as_slice() else {
        eprintln!("picture <file.gcode> <out> [#rrggbb ...]");
        return Ok(());
    };
    let layers = brixell_core::gcode::toolpaths(&std::fs::read_to_string(gcode)?);
    let t0 = std::time::Instant::now();
    let p = brixell_engine::picture::pictures(&layers, colors, (720, 540), 240);
    println!("{:.0} ms", t0.elapsed().as_secs_f64() * 1000.0);
    std::fs::write(format!("{out}-whole.png"), p.whole)?;
    std::fs::write(format!("{out}-closeup.png"), p.closeup)
}
