//! Fills the placeholders in the printer's custom G-code, such as
//! `[first_layer_temperature[initial_tool]]` or `{print_bed_min[0]}`.
//!
//! Only plain names with an optional index are supported. Anything more
//! (conditions, maths) is refused with a clear message instead of sending
//! half-filled G-code to the printer.

/// Looks up a value by name and optional index.
pub trait Vars {
    fn get(&self, name: &str, index: Option<usize>) -> Option<String>;
}

impl<F: Fn(&str, Option<usize>) -> Option<String>> Vars for F {
    fn get(&self, name: &str, index: Option<usize>) -> Option<String> {
        self(name, index)
    }
}

fn is_name(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// `name` or `name[3]` or `name[initial_tool]`.
fn parse(expr: &str, vars: &dyn Vars) -> Option<String> {
    let expr = expr.trim();
    if let Some(open) = expr.find('[') {
        let name = &expr[..open];
        let idx_text = expr[open + 1..].strip_suffix(']')?;
        if !is_name(name) {
            return None;
        }
        let index = match idx_text.trim().parse::<usize>() {
            Ok(i) => i,
            Err(_) if is_name(idx_text.trim()) => {
                vars.get(idx_text.trim(), None)?.trim().parse().ok()?
            }
            Err(_) => return None,
        };
        vars.get(name, Some(index))
    } else if is_name(expr) {
        vars.get(expr, None)
    } else {
        None
    }
}

/// Finds the end of a bracket that may contain one nested `[...]`.
fn closing(text: &str, open: char, close: char) -> Option<usize> {
    let mut depth = 0usize;
    for (i, c) in text.char_indices() {
        if c == open {
            depth += 1;
        } else if c == close {
            depth = depth.checked_sub(1)?;
            if depth == 0 {
                return Some(i);
            }
        }
    }
    None
}

pub fn expand(text: &str, vars: &dyn Vars) -> Result<String, String> {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find(['[', '{']) {
        out.push_str(&rest[..start]);
        let tail = &rest[start..];
        let (open, close) = if tail.starts_with('[') {
            ('[', ']')
        } else {
            ('{', '}')
        };
        let Some(end) = closing(tail, open, close) else {
            return Err(format!("unclosed `{open}` in custom G-code"));
        };
        let inner = &tail[1..end];
        match parse(inner, vars) {
            Some(value) => out.push_str(&value),
            None => {
                return Err(format!(
                    "custom G-code uses `{}`, which the Brixell engine cannot fill in yet",
                    &tail[..=end]
                ));
            }
        }
        rest = &tail[end + 1..];
    }
    out.push_str(rest);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(name: &str, index: Option<usize>) -> Option<String> {
        match (name, index) {
            ("initial_tool", None) => Some("0".into()),
            ("first_layer_temperature", Some(0)) => Some("215".into()),
            ("print_bed_min", Some(1)) => Some("0".into()),
            ("layer_num", None) => Some("7".into()),
            _ => None,
        }
    }

    #[test]
    fn fills_names_and_indexes() {
        let t =
            "M104 S[first_layer_temperature[initial_tool]]\n; y = {print_bed_min[1]} [layer_num]";
        assert_eq!(expand(t, &vars).unwrap(), "M104 S215\n; y = 0 7");
    }

    #[test]
    fn refuses_what_it_cannot_fill() {
        assert!(expand("{if layer_num > 1}M106{endif}", &vars).is_err());
        assert!(expand("[unknown_thing]", &vars).is_err());
        assert!(expand("[oops", &vars).is_err());
    }
}
