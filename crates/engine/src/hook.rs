//! Runs the [`LayerHook`](brixell_core::layer_hook::LayerHook)s of a job over
//! the planned lines, and checks what they answer before it is printed.

use crate::config::Config;
use crate::gcode::Tweak;
use crate::geom::{self, Shapes, to_mm};
use crate::toolpath::{LayerPaths, Path, Role};
use brixell_core::engine::{CancelToken, SliceError, SliceJob};
use brixell_core::layer_hook::{Outline, PlannedLayer, PlannedPath, PrintInfo};
use rayon::prelude::*;
use std::sync::Arc;

/// Points handed over at a time: enough to be quick, few enough for the
/// interface to show progress and for a cancel to be heard.
const BATCH_POINTS: usize = 60_000;
/// Most points a hook may leave on one layer.
const MAX_POINTS: usize = 2_000_000;
/// How far a line may leave its layer upwards, mm.
const MAX_RISE: f64 = 5.0;
const MAX_FLOW: f64 = 3.0;

const ROLES: [(Role, &str); 16] = [
    (Role::OuterWall, "outerWall"),
    (Role::InnerWall, "innerWall"),
    (Role::SparseInfill, "sparseInfill"),
    (Role::SolidInfill, "solidInfill"),
    (Role::TopSurface, "topSurface"),
    (Role::BottomSurface, "bottomSurface"),
    (Role::OverhangWall, "overhangWall"),
    (Role::Bridge, "bridge"),
    (Role::InternalBridge, "internalBridge"),
    (Role::GapFill, "gapFill"),
    (Role::Skirt, "skirt"),
    (Role::Brim, "brim"),
    (Role::Support, "support"),
    (Role::SupportInterface, "supportInterface"),
    (Role::PrimeTower, "primeTower"),
    (Role::Ironing, "ironing"),
];

fn name(role: Role) -> &'static str {
    ROLES
        .iter()
        .find(|(r, _)| *r == role)
        .map_or("sparseInfill", |(_, n)| n)
}

type Changed = (Arc<Vec<LayerPaths>>, Vec<Vec<Tweak>>);

/// Every hook in turn; each sees what the one before it left.
pub fn run(
    cfg: &Config,
    job: &SliceJob,
    slices: &[Shapes],
    planned: &Arc<Vec<LayerPaths>>,
    cancel: &CancelToken,
) -> Result<Changed, SliceError> {
    let mut paths = planned.as_ref().clone();
    let mut tweaks: Vec<Vec<Tweak>> = paths
        .iter()
        .map(|l| vec![Tweak::default(); l.paths.len()])
        .collect();
    let info = PrintInfo {
        layer_count: paths.len(),
        nozzle: cfg.nozzle,
        bed: [cfg.bed_min.0, cfg.bed_min.1, cfg.bed_max.0, cfg.bed_max.1],
        max_height: cfg.max_height,
        objects: job.objects.iter().map(|o| o.name.clone()).collect(),
    };
    for hook in &job.plate.hooks {
        let mut from = 0;
        while from < paths.len() {
            if cancel.is_cancelled() {
                return Err(SliceError::Cancelled);
            }
            let mut to = from;
            let mut points = 0;
            while to < paths.len() && points < BATCH_POINTS {
                points += paths[to]
                    .paths
                    .iter()
                    .map(|p| p.points.len())
                    .sum::<usize>();
                to += 1;
            }
            let batch: Vec<PlannedLayer> = (from..to)
                .into_par_iter()
                .map(|i| planned_layer(&paths[i], &tweaks[i], i, slices))
                .collect();
            let answer = hook.0.change(&info, batch, cancel).map_err(|e| {
                if cancel.is_cancelled() {
                    SliceError::Cancelled
                } else {
                    SliceError::Hook(e)
                }
            })?;
            for layer in answer {
                if !(from..to).contains(&layer.index) {
                    return Err(SliceError::Hook(format!(
                        "layer {} was not asked for",
                        layer.index
                    )));
                }
                let i = layer.index;
                let (new, tw) = accept(cfg, job, &paths[i], &tweaks[i], layer.paths)
                    .map_err(|e| SliceError::Hook(format!("layer {i}: {e}")))?;
                paths[i].paths = new;
                tweaks[i] = tw;
            }
            from = to;
        }
    }
    Ok((Arc::new(paths), tweaks))
}

/// Highest point a line of the layer reaches when it leaves its layer.
pub fn top(lp: &LayerPaths) -> f64 {
    let rise = lp
        .paths
        .iter()
        .flat_map(|p| &p.scarf_z)
        .fold(0.0f64, |a, &b| a.max(b));
    if rise > 0.0 {
        lp.layer.print_z + rise
    } else {
        0.0
    }
}

fn outline(shapes: Option<&Shapes>) -> Outline {
    shapes
        .into_iter()
        .flatten()
        .flatten()
        .map(|c| flat(c))
        .collect()
}

fn flat(points: &[geom::Point]) -> Vec<f64> {
    points
        .iter()
        .flat_map(|p| [to_mm(p.x), to_mm(p.y)])
        .collect()
}

fn planned_layer(
    lp: &LayerPaths,
    tweaks: &[Tweak],
    index: usize,
    slices: &[Shapes],
) -> PlannedLayer {
    PlannedLayer {
        index,
        z: lp.layer.print_z,
        height: lp.layer.height,
        outline: outline(slices.get(lp.index)),
        below: outline(lp.index.checked_sub(1).and_then(|i| slices.get(i))),
        paths: lp
            .paths
            .iter()
            .zip(tweaks)
            .enumerate()
            .map(|(i, (p, t))| PlannedPath {
                feature: name(p.role).to_owned(),
                points: flat(&p.points),
                width: p.width,
                flow: t.flow,
                speed: t.speed,
                fan: t.fan,
                z: p.scarf_z.clone(),
                object: p.object,
                from: Some(i),
            })
            .collect(),
    }
}

/// Turns a hook's lines back into the engine's, or says what is wrong.
fn accept(
    cfg: &Config,
    job: &SliceJob,
    old: &LayerPaths,
    old_tweaks: &[Tweak],
    lines: Vec<PlannedPath>,
) -> Result<(Vec<Path>, Vec<Tweak>), String> {
    if lines.iter().map(|l| l.points.len() / 2).sum::<usize>() > MAX_POINTS {
        return Err("too many points".into());
    }
    let mut paths: Vec<Path> = Vec::with_capacity(lines.len());
    let mut tweaks = Vec::with_capacity(lines.len());
    for (n, line) in lines.into_iter().enumerate() {
        let bad = |what: &str| Err(format!("path {n}: {what}"));
        let Some(&(role, _)) = ROLES.iter().find(|(_, r)| *r == line.feature) else {
            return bad(&format!("unknown feature \"{}\"", line.feature));
        };
        if line.points.len() < 4 || line.points.len() % 2 != 0 {
            return bad("a line needs at least two points, as x and y pairs");
        }
        let (x0, y0) = (cfg.bed_min.0 - 0.001, cfg.bed_min.1 - 0.001);
        let (x1, y1) = (cfg.bed_max.0 + 0.001, cfg.bed_max.1 + 0.001);
        let inside = |p: &[f64; 2]| (x0..=x1).contains(&p[0]) && (y0..=y1).contains(&p[1]);
        let count = line.points.len() / 2;
        if !line.points.as_chunks().0.iter().all(inside) {
            return bad("it leaves the bed");
        }
        if !(0.05..=cfg.nozzle * 4.0).contains(&line.width) {
            return bad("the width does not fit the nozzle");
        }
        if !(0.0..=MAX_FLOW).contains(&line.flow) {
            return bad("the flow must be from 0 to 3");
        }
        if line.speed.is_some_and(|s| !(1.0..=2000.0).contains(&s)) {
            return bad("the speed must be from 1 to 2000 mm/s");
        }
        if line.fan.is_some_and(|f| !(0.0..=100.0).contains(&f)) {
            return bad("the fan must be from 0 to 100");
        }
        if !line.z.is_empty() {
            if line.z.len() != count {
                return bad("z needs one value per point");
            }
            let low = -old.layer.height;
            let high = MAX_RISE.min(cfg.max_height - old.layer.print_z);
            if !line.z.iter().all(|z| (low..=high.max(0.0)).contains(z)) {
                return bad("z goes too far from its layer");
            }
        }
        if line.object >= job.objects.len().max(1) {
            return bad("there is no such object");
        }
        let source = match line.from {
            Some(i) => match old.paths.get(i) {
                Some(p) => Some((p, old_tweaks.get(i).copied().unwrap_or_default())),
                None => return bad("`from` is not a line of this layer"),
            },
            None => None,
        };
        let points: Vec<geom::Point> = line
            .points
            .as_chunks()
            .0
            .iter()
            .map(|&[x, y]| geom::point_mm(x, y))
            .collect();
        // Widths and flows per point only make sense on the same points.
        let same = source.is_some_and(|(p, _)| p.points == points);
        let like = source.map(|(p, _)| p);
        paths.push(Path {
            role,
            width: line.width,
            overhang: like.map_or(0, |p| p.overhang),
            widths: like
                .filter(|p| same && (p.width - line.width).abs() < 1e-9)
                .map_or_else(Vec::new, |p| p.widths.clone()),
            object: line.object,
            travel_inside: like.is_some_and(|p| p.travel_inside) && line.from == Some(n),
            // A new line prints with whatever the line before it uses.
            tool: like.map_or_else(
                || paths.last().or(old.paths.first()).and_then(|p| p.tool),
                |p| p.tool,
            ),
            region: like.map_or(0, |p| p.region),
            scarf_z: line.z,
            scarf_flow: like
                .filter(|_| same)
                .map_or_else(Vec::new, |p| p.scarf_flow.clone()),
            points,
        });
        tweaks.push(Tweak {
            speed: line.speed,
            flow: line.flow,
            fan: line.fan,
        });
    }
    Ok((paths, tweaks))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::BrixellEngine;
    use crate::testing;
    use brixell_core::engine::PlacedObject;
    use brixell_core::layer_hook::{ChangedLayer, Hook, LayerHook};

    /// A hook made of a function over one layer.
    struct Each<F>(F);

    impl<F> LayerHook for Each<F>
    where
        F: Fn(&PlannedLayer) -> Option<Vec<PlannedPath>> + Send + Sync,
    {
        fn key(&self) -> String {
            "test".into()
        }

        fn change(
            &self,
            _: &PrintInfo,
            layers: Vec<PlannedLayer>,
            _: &CancelToken,
        ) -> Result<Vec<ChangedLayer>, String> {
            Ok(layers
                .iter()
                .filter_map(|l| {
                    (self.0)(l).map(|paths| ChangedLayer {
                        index: l.index,
                        paths,
                    })
                })
                .collect())
        }
    }

    fn slice<F>(each: Option<F>) -> Result<String, SliceError>
    where
        F: Fn(&PlannedLayer) -> Option<Vec<PlannedPath>> + Send + Sync + 'static,
    {
        let cube = PlacedObject {
            name: "cube".into(),
            mesh: testing::cube(100.0, 100.0, 12.0, 3.0),
            filament: 1,
            extras: Default::default(),
        };
        let mut job = testing::job(vec![cube], std::path::PathBuf::new());
        if let Some(f) = each {
            job.plate.hooks.push(Hook(Arc::new(Each(f))));
        }
        BrixellEngine::new()
            .slice_to_string(&job, &CancelToken::default())
            .map(|(text, _)| text)
    }

    type NoHook = fn(&PlannedLayer) -> Option<Vec<PlannedPath>>;

    fn plain() -> String {
        slice(None::<NoHook>).unwrap()
    }

    #[test]
    fn a_hook_that_answers_the_same_lines_changes_nothing() {
        assert_eq!(slice(Some(|_: &PlannedLayer| None)).unwrap(), plain());
        let same = slice(Some(|l: &PlannedLayer| Some(l.paths.clone()))).unwrap();
        assert_eq!(same, plain());
    }

    #[test]
    fn sees_the_outline_of_the_layer_and_of_the_one_under_it() {
        let text = slice(Some(|l: &PlannedLayer| {
            assert_eq!(l.outline.len(), 1);
            assert_eq!(l.outline[0].len(), 8, "four corners");
            assert_eq!(l.below.len(), usize::from(l.index > 0));
            assert!(l.paths.iter().any(|p| p.feature == "outerWall"));
            None
        }));
        assert!(text.is_ok());
    }

    #[test]
    fn drops_and_adds_lines() {
        let text = slice(Some(|l: &PlannedLayer| {
            let mut out: Vec<PlannedPath> = l
                .paths
                .iter()
                .filter(|p| p.feature != "sparseInfill")
                .cloned()
                .collect();
            if l.index == 5 {
                out.push(PlannedPath {
                    feature: "gapFill".into(),
                    points: vec![101.0, 101.0, 105.5, 101.0],
                    width: 0.4,
                    flow: 1.0,
                    speed: Some(33.0),
                    fan: Some(20.0),
                    z: Vec::new(),
                    object: 0,
                    from: None,
                });
            }
            Some(out)
        }))
        .unwrap();
        assert!(plain().contains(";TYPE:Sparse infill"));
        assert!(!text.contains(";TYPE:Sparse infill"));
        assert!(text.contains("X105.5"));
        assert!(text.contains("M106 S51"), "20% fan");
    }

    #[test]
    fn a_raised_line_is_never_crossed_by_a_travel() {
        let text = slice(Some(|l: &PlannedLayer| {
            (l.index == 5).then(|| {
                let mut out = l.paths.clone();
                out[0].z = vec![1.0; out[0].points.len() / 2];
                out
            })
        }))
        .unwrap();
        let (mut z, mut high) = (0.0f64, false);
        let mut after = 0;
        for line in text
            .lines()
            .filter(|l| l.starts_with("G1 ") || l.starts_with("G0 "))
        {
            let word = |c: char| {
                line.split(' ')
                    .find_map(|w| w.strip_prefix(c))
                    .and_then(|v| v.parse::<f64>().ok())
            };
            z = word('Z').unwrap_or(z);
            high |= (z - 2.2).abs() < 0.01;
            let moves = word('X').is_some() && word('E').is_none();
            // Up to the layer that is as high as the raised line.
            if high && moves && z < 2.15 {
                after += 1;
            }
        }
        assert!(high, "the raised line is printed");
        assert_eq!(after, 0, "travels under the raised line");
    }

    #[test]
    fn a_speed_never_melts_more_than_the_hotend_can() {
        let fast = |l: &PlannedLayer| {
            let mut out = l.paths.clone();
            for p in &mut out {
                p.speed = Some(2000.0);
                p.flow = 2.0;
            }
            Some(out)
        };
        let cfg = testing::config();
        let text = slice(Some(fast)).unwrap();
        let limit = cfg.limit_flow(2000.0, 0.4 * 2.0, 0.2) * 60.0;
        for line in text.lines().skip_while(|l| !l.contains(";LAYER_CHANGE")) {
            if let (true, Some(f)) = (
                line.contains(" E") && line.contains(" X"),
                line.split(" F").nth(1).and_then(|f| f.parse::<f64>().ok()),
            ) {
                assert!(f <= limit * 1.1, "{line} over {limit}");
            }
        }
    }

    #[test]
    fn refuses_nonsense_and_says_where() {
        type Break = fn(&mut PlannedPath);
        let cases: [(Break, &str); 8] = [
            (|p| p.points[0] = 9999.0, "leaves the bed"),
            (|p| p.points[0] = f64::NAN, "leaves the bed"),
            (|p| p.points.truncate(3), "two points"),
            (|p| p.feature = "magic".into(), "unknown feature"),
            (|p| p.width = 9.0, "width"),
            (|p| p.flow = f64::INFINITY, "flow"),
            (|p| p.speed = Some(-1.0), "speed"),
            (|p| p.z = vec![-3.0; p.points.len() / 2], "too far"),
        ];
        for (change, says) in cases {
            let err = slice(Some(move |l: &PlannedLayer| {
                let mut out = l.paths.clone();
                change(&mut out[0]);
                Some(out)
            }))
            .unwrap_err();
            assert!(
                matches!(&err, SliceError::Hook(e) if e.starts_with("layer 0") && e.contains(says)),
                "{says}: {err}"
            );
        }
    }
}
