//! Looks at G-code a plugin changed before a printer ever sees it.
//!
//! Every line that was already there may stay, move or go. A new line has to
//! be one of the commands a print needs, with safe values: nothing that
//! writes the printer's memory, updates its firmware, runs a script or heats
//! past what the filament allows.

use crate::{PluginError, Result};
use std::collections::HashMap;
use std::hash::{BuildHasher, RandomState};

/// What the printer and filaments of the plate allow.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Limits {
    pub nozzle: f64,
    pub bed: f64,
    pub chamber: f64,
    /// `min x, min y, max x, max y`.
    pub area: [f64; 4],
    pub height: f64,
}

/// Commands a plugin may add. Everything else must come from the original.
const ALLOWED: &[&str] = &[
    "G0",
    "G1",
    "G2",
    "G3",
    "G4",
    "G10",
    "G11",
    "G17",
    "G21",
    "G90",
    "G91",
    "G92",
    "M0",
    "M1",
    "M73",
    "M82",
    "M83",
    "M104",
    "M105",
    "M106",
    "M107",
    "M109",
    "M114",
    "M117",
    "M118",
    "M140",
    "M141",
    "M190",
    "M191",
    "M204",
    "M205",
    "M220",
    "M221",
    "M240",
    "M300",
    "M400",
    "M412",
    "M486",
    "M600",
    "M601",
    "M900",
    "PAUSE",
    "SET_VELOCITY_LIMIT",
    "SET_PRESSURE_ADVANCE",
    "EXCLUDE_OBJECT_START",
    "EXCLUDE_OBJECT_END",
    "EXCLUDE_OBJECT_DEFINE",
    "TIMELAPSE_TAKE_FRAME",
];

/// Refuses what is dangerous, saying which line.
pub fn check(before: &str, after: &str, limits: &Limits) -> Result<()> {
    if after.len() > before.len() * 4 + 16 * 1024 * 1024 {
        return Err(refuse(0, "it grew too much"));
    }
    if !after.lines().any(|l| {
        let l = l.trim_start();
        l.starts_with("G1 ") || l.starts_with("G0 ")
    }) {
        return Err(refuse(0, "there is no print left"));
    }
    // Printers find where they are with G28; without it every place is wrong.
    let homes = |text: &str| {
        text.lines()
            .filter(|l| command_of(code(l)) == "G28")
            .count()
    };
    if homes(after) < homes(before) {
        return Err(refuse(0, "the printer has to find its corner first (G28)"));
    }
    let state = RandomState::new();
    // A relative move adds up, so each one is known only as many times as it
    // was there; and no line is known in the other way of counting.
    let mut known: HashMap<u64, usize> = HashMap::new();
    let mut relative = false;
    for line in before.lines().map(code) {
        relative = counting(line, relative);
        *known.entry(state.hash_one((line, relative))).or_default() += 1;
    }
    let odd = |l: &str| l.chars().any(|c| c.is_control() && c != '\t');
    let mut at = [f64::NAN; 3];
    relative = false;
    for (n, raw) in after.lines().enumerate() {
        // Some printers end a line where this file does not.
        if odd(raw) && !before.lines().any(|l| l == raw) {
            return Err(refuse(n + 1, "it has a hidden character"));
        }
        let line = code(raw);
        if line.is_empty() {
            continue;
        }
        relative = counting(line, relative);
        let new = match known.get_mut(&state.hash_one((line, relative))) {
            Some(0) | None => true,
            Some(left) => {
                *left -= usize::from(relative);
                false
            }
        };
        let mut words = line.split_ascii_whitespace();
        let command = words.next().unwrap_or_default().to_ascii_uppercase();
        let args: Vec<&str> = words.collect();
        let value = |letter: char| -> Option<f64> {
            args.iter().find_map(|w| {
                let rest = w.strip_prefix([letter, letter.to_ascii_lowercase()])?;
                rest.parse().ok()
            })
        };
        if new {
            allowed(&command, &args, line).map_err(|e| refuse(n + 1, &e))?;
            let heat = |max: f64| {
                let asked: Vec<f64> = ['S', 'R'].into_iter().filter_map(value).collect();
                if asked.is_empty() {
                    return Err(refuse(n + 1, "a temperature without a value"));
                }
                match asked.iter().find(|t| !(0.0..=max).contains(*t)) {
                    Some(t) => Err(refuse(
                        n + 1,
                        &format!("{t} °C is over the limit of {max} °C"),
                    )),
                    None => Ok(()),
                }
            };
            match command.as_str() {
                "M104" | "M109" => heat(limits.nozzle)?,
                "M140" | "M190" => heat(limits.bed)?,
                "M141" | "M191" => heat(limits.chamber)?,
                "M220" | "M221" => match value('S') {
                    Some(s) if (10.0..=300.0).contains(&s) => {}
                    _ => return Err(refuse(n + 1, "speed and flow go from 10 to 300%")),
                },
                _ => {}
            }
        }
        match command.as_str() {
            "G28" => at = [0.0, 0.0, f64::NAN],
            // Another name for the same place: the bed cannot be checked
            // from here on, so a plugin may only reset the filament.
            "G92" if new && ['X', 'Y', 'Z'].iter().any(|&a| value(a).is_some()) => {
                return Err(refuse(n + 1, "it moves the origin"));
            }
            "G0" | "G1" | "G2" | "G3" => {
                let from = at;
                for (i, axis) in ['X', 'Y', 'Z'].into_iter().enumerate() {
                    let Some(v) = value(axis) else { continue };
                    if new && relative && at[i].is_nan() {
                        return Err(refuse(n + 1, &format!("nobody knows where {axis} is yet")));
                    }
                    at[i] = if relative { at[i] + v } else { v };
                    if new && limits.leaves(i, at[i]) {
                        return Err(refuse(n + 1, &format!("{axis} leaves the printer")));
                    }
                }
                if new && matches!(command.as_str(), "G2" | "G3") {
                    let middle = [value('I'), value('J')].map(Option::unwrap_or_default);
                    if value('R').is_some() || !arc_fits(from, at, middle, command == "G2", limits)
                    {
                        return Err(refuse(n + 1, "the arc leaves the printer"));
                    }
                }
                if new && value('F').is_some_and(|f| !(1.0..=120_000.0).contains(&f)) {
                    return Err(refuse(n + 1, "that speed is not one"));
                }
            }
            _ => {}
        }
    }
    Ok(())
}

impl Limits {
    /// Whether a place on this axis is out of the printer.
    fn leaves(&self, axis: usize, v: f64) -> bool {
        let (low, high) = match axis {
            0 => (self.area[0], self.area[2]),
            1 => (self.area[1], self.area[3]),
            _ => (0.0, self.height),
        };
        !(low - 0.01..=high + 0.01).contains(&v)
    }
}

/// Whether the way between the ends of an arc stays inside too.
fn arc_fits(
    from: [f64; 3],
    to: [f64; 3],
    middle: [f64; 2],
    clockwise: bool,
    limits: &Limits,
) -> bool {
    use std::f64::consts::{FRAC_PI_2, TAU};
    let center = [from[0] + middle[0], from[1] + middle[1]];
    let radius = middle[0].hypot(middle[1]);
    let angle = |p: [f64; 3]| (p[1] - center[1]).atan2(p[0] - center[0]);
    let turn = |to: f64| {
        let side = to - angle(from);
        (if clockwise { -side } else { side }).rem_euclid(TAU)
    };
    // The same start and end is a whole circle.
    let whole = (from[0] - to[0]).hypot(from[1] - to[1]) < 0.001;
    let sweep = if whole { TAU } else { turn(angle(to)) };
    radius.is_finite()
        && (0..4).all(|k| {
            let a = f64::from(k) * FRAC_PI_2;
            turn(a) > sweep
                || !(limits.leaves(0, center[0] + radius * a.cos())
                    || limits.leaves(1, center[1] + radius * a.sin()))
        })
}

fn command_of(line: &str) -> String {
    let word = line.split_ascii_whitespace().next();
    word.unwrap_or_default().to_ascii_uppercase()
}

/// Whether places count from the last one (G91) once this line is done.
fn counting(line: &str, relative: bool) -> bool {
    match command_of(line).as_str() {
        "G90" => false,
        "G91" => true,
        _ => relative,
    }
}

fn allowed(command: &str, args: &[&str], line: &str) -> std::result::Result<(), String> {
    let tool = command
        .strip_prefix('T')
        .is_some_and(|n| n.len() <= 2 && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    if !tool && !ALLOWED.contains(&command) {
        return Err(format!("a plugin may not add {}", first(command)));
    }
    // Two commands on one line, or an expression the printer would work out.
    let free_text = matches!(command, "M117" | "M118");
    if line.contains(['{', '}', '`']) || (!free_text && line.contains(['"', '\''])) {
        return Err("it has something to be worked out by the printer".into());
    }
    // Each part is a letter and its number, once: printers disagree on what
    // anything else means, so what was checked might not be what runs.
    if command.starts_with(['G', 'M']) && !free_text && command != "M486" {
        let mut seen = Vec::new();
        for word in args {
            let mut rest = word.chars();
            let letter = rest.next().unwrap_or_default().to_ascii_uppercase();
            let number = rest.as_str();
            let plain = number.is_empty()
                || (number.parse::<f64>().is_ok()
                    && !number.contains(|c: char| c.is_ascii_alphabetic()));
            if !letter.is_ascii_uppercase()
                || matches!(letter, 'G' | 'M' | 'N')
                || !plain
                || seen.contains(&letter)
            {
                return Err(format!("\"{}\" is not clear", first(word)));
            }
            seen.push(letter);
        }
    }
    Ok(())
}

fn first(s: &str) -> String {
    s.chars().take(40).collect()
}

/// The line without its comment.
fn code(line: &str) -> &str {
    line.split(';').next().unwrap_or_default().trim()
}

fn refuse(line: usize, why: &str) -> PluginError {
    PluginError::new(
        "pluginGcode",
        if line == 0 {
            why.to_owned()
        } else {
            format!("line {line}: {why}")
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMITS: Limits = Limits {
        nozzle: 240.0,
        bed: 100.0,
        chamber: 60.0,
        area: [0.0, 0.0, 250.0, 250.0],
        height: 260.0,
    };
    const BEFORE: &str = "M104 S260 ; from the profile\nG28\nM8000 I1\nG90\nG1 X10 Y10 Z0.2 F3000\nG1 X20 Y10 E1\nG1 X-5 Y0 ; the printer's own corner\n";

    #[test]
    fn lets_a_print_be_changed() {
        assert_eq!(check(BEFORE, BEFORE, &LIMITS), Ok(()));
        let after = "G28\nM8000 I1\nG90\nG1 X-5 Y0\nG1 X10 Y10 Z0.2 F3000\nM104 S230\nM106 S128\nT1\nG91\nG1 Z1\nG90\nM117 It's 50% done\nG1 X20 Y10 E2 ; more\nM600\n";
        assert_eq!(check(BEFORE, after, &LIMITS), Ok(()));
    }

    #[test]
    fn refuses_what_could_hurt_the_printer_or_the_person() {
        for bad in [
            "M104 S500",
            "m104 s500",
            "M109 R300",
            "M140 S140",
            "M104",
            "M500",
            "M502",
            "M997",
            "M303 E0 S240 C8",
            "M92 E900",
            "M211 S0",
            "M302 P1",
            "SAVE_CONFIG",
            "RUN_SHELL_COMMAND CMD=x",
            "FIRMWARE_RESTART",
            "SET_HEATER_TEMPERATURE HEATER=extruder TARGET=400",
            "G1 X9999",
            "G1 Z-1",
            "G1 XNaN",
            "G1 X1 F0",
            "G92 X500",
            "G1 X1 M104 S500",
            "G1 X{printer.x}",
            "M117 {action_call('x')}",
            "M221 S900",
            "M117 hi\rM500",
            "; hi\rM500",
            "M104 S200 S500",
            "M104 S200 R500",
            "G1 X 9999",
            "G1 X1e9",
            "G28\nG91\nG1 Z-50",
            "G2 X20 Y10 I0 J-400",
            "G2 X30 Y10 R5",
            "G1 X245 Y100\nG3 X245 Y120 I0 J10",
        ] {
            let after = format!("{BEFORE}{bad}\n");
            let r = check(BEFORE, &after, &LIMITS);
            assert_eq!(r.err().map(|e| e.code), Some("pluginGcode"), "{bad}");
        }
    }

    #[test]
    fn follows_relative_moves() {
        let many = format!("{BEFORE}G1 X200 Y10 Z1\nG91\n{}", "G1 X20\n".repeat(4));
        let err = check(BEFORE, &many, &LIMITS).unwrap_err();
        assert!(err.detail.starts_with("line 12"), "{err}");
        assert!(check(BEFORE, "", &LIMITS).is_err());
    }

    #[test]
    fn a_known_line_does_not_get_another_meaning() {
        let before = "G28\nG90\nG1 X200 Y200 Z5\nG91\nG1 X30\nG90\n";
        assert_eq!(check(before, before, &LIMITS), Ok(()));
        for after in [
            "G28\nG90\nG1 X200 Y200 Z5\nG91\nG1 X200 Y200 Z5\n",
            "G28\nG90\nG1 X200 Y200 Z5\nG91\nG1 X30\nG1 X30\nG90\n",
            "G90\nG1 X200 Y200 Z5\nG91\nG1 X30\nG90\n",
        ] {
            assert!(check(before, after, &LIMITS).is_err(), "{after}");
        }
    }

    #[test]
    fn an_arc_that_stays_inside_is_fine() {
        let after = format!("{BEFORE}G1 X245 Y120\nG3 X235 Y120 I-5 J0\nG2 X245 Y120 I5 J0 E1\n");
        assert_eq!(check(BEFORE, &after, &LIMITS), Ok(()));
    }
}
