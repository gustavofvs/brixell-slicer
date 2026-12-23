//! Fills the printer's custom G-code, such as
//! `[first_layer_temperature[initial_tool]]`, `{print_bed_min[0]}` or the
//! filament change macro with `{local x = ...}` and `{if ...}...{endif}`.
//!
//! This is our own small reading of the macro language that printer
//! profiles use: names with an optional index, maths, comparisons, `and`,
//! `or`, `not`, `a ? b : c`, `=~ /A|B/`, a few functions, local variables
//! and conditions. Anything else is refused with a clear message instead of
//! sending half-filled G-code to the printer.

use std::collections::HashMap;

/// Looks up a value by name and optional index.
pub trait Vars {
    fn get(&self, name: &str, index: Option<usize>) -> Option<String>;
}

impl<F: Fn(&str, Option<usize>) -> Option<String>> Vars for F {
    fn get(&self, name: &str, index: Option<usize>) -> Option<String> {
        self(name, index)
    }
}

#[derive(Clone, Debug, PartialEq)]
enum Value {
    Num(f64),
    Str(String),
    Bool(bool),
    /// `(1, 2, 3)`, read with an index.
    List(Vec<Value>),
}

impl Value {
    fn from_text(s: &str) -> Value {
        let t = s.trim();
        match t {
            "true" => Value::Bool(true),
            "false" => Value::Bool(false),
            _ => t
                .parse::<f64>()
                .map(Value::Num)
                .unwrap_or_else(|_| Value::Str(s.to_string())),
        }
    }

    fn num(&self) -> Result<f64, String> {
        match self {
            Value::Num(n) => Ok(*n),
            Value::Bool(b) => Ok(if *b { 1.0 } else { 0.0 }),
            Value::Str(s) => s
                .trim()
                .parse()
                .map_err(|_| format!("`{s}` is not a number")),
            Value::List(_) => Err("a list needs an index".into()),
        }
    }

    fn truth(&self) -> bool {
        match self {
            Value::Num(n) => *n != 0.0,
            Value::Bool(b) => *b,
            Value::Str(s) => !s.is_empty(),
            Value::List(l) => !l.is_empty(),
        }
    }

    fn text(&self) -> String {
        match self {
            Value::Num(n) => format_num(*n),
            Value::Bool(b) => b.to_string(),
            Value::Str(s) => s.clone(),
            Value::List(l) => l.iter().map(Value::text).collect::<Vec<_>>().join(","),
        }
    }
}

/// Whole numbers without a point, others with up to 5 decimals.
fn format_num(n: f64) -> String {
    if n.fract() == 0.0 && n.abs() < 1e15 {
        return format!("{}", n as i64);
    }
    let s = format!("{n:.5}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

#[derive(Clone, Debug, PartialEq)]
enum Tok {
    Num(f64),
    Str(String),
    /// `/A|B/` after `=~` or `!~`.
    Regex(String),
    Name(String),
    Op(&'static str),
}

fn tokens(s: &str) -> Result<Vec<Tok>, String> {
    const OPS: [&str; 25] = [
        "==", "=~", "!~", "!=", "<>", "<=", ">=", "&&", "||", "<", ">", "+", "-", "*", "/", "%",
        "(", ")", "[", "]", "?", ":", ",", ";", "=",
    ];
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    'outer: while i < b.len() {
        let c = b[i] as char;
        if c.is_whitespace() {
            i += 1;
            continue;
        }
        if c.is_ascii_digit() || (c == '.' && b.get(i + 1).is_some_and(u8::is_ascii_digit)) {
            let start = i;
            while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.') {
                i += 1;
            }
            let n = s[start..i].parse().map_err(|_| "bad number".to_string())?;
            out.push(Tok::Num(n));
            continue;
        }
        if c.is_ascii_alphabetic() || c == '_' {
            let start = i;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'_') {
                i += 1;
            }
            out.push(Tok::Name(s[start..i].to_string()));
            continue;
        }
        if c == '"' {
            let end = s[i + 1..].find('"').ok_or("unclosed string")?;
            out.push(Tok::Str(s[i + 1..i + 1 + end].to_string()));
            i += end + 2;
            continue;
        }
        if c == '/' && matches!(out.last(), Some(Tok::Op("=~" | "!~"))) {
            let end = s[i + 1..].find('/').ok_or("unclosed pattern")?;
            out.push(Tok::Regex(s[i + 1..i + 1 + end].to_string()));
            i += end + 2;
            continue;
        }
        if c == '!' && !matches!(b.get(i + 1), Some(b'=' | b'~')) {
            out.push(Tok::Name("not".into()));
            i += 1;
            continue;
        }
        for op in OPS {
            if s[i..].starts_with(op) {
                out.push(Tok::Op(op));
                i += op.len();
                continue 'outer;
            }
        }
        return Err(format!("unexpected `{c}`"));
    }
    Ok(out)
}

struct Parser<'a> {
    toks: Vec<Tok>,
    at: usize,
    vars: &'a dyn Vars,
    locals: HashMap<String, Value>,
}

impl Parser<'_> {
    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.at)
    }

    fn eat_op(&mut self, op: &str) -> bool {
        if matches!(self.peek(), Some(Tok::Op(o)) if *o == op) {
            self.at += 1;
            true
        } else {
            false
        }
    }

    fn eat_name(&mut self, name: &str) -> bool {
        if matches!(self.peek(), Some(Tok::Name(n)) if n == name) {
            self.at += 1;
            true
        } else {
            false
        }
    }

    fn expect(&mut self, op: &str) -> Result<(), String> {
        if self.eat_op(op) {
            Ok(())
        } else {
            Err(format!("expected `{op}`"))
        }
    }

    /// A whole value: `a ? b : c`, or anything simpler. Both sides are read,
    /// but only the chosen one may fail.
    fn value(&mut self) -> Result<Value, String> {
        let cond = self.or()?;
        if !self.eat_op("?") {
            return Ok(cond);
        }
        let from = self.at;
        let yes = self.value();
        if yes.is_err() {
            self.at = from;
            self.skip_to_colon()?;
        }
        self.expect(":")?;
        if cond.truth() {
            // The other side still has to be stepped over.
            let from = self.at;
            if self.value().is_err() {
                self.at = from;
                self.skip_to_colon()?;
            }
            yes
        } else {
            self.value()
        }
    }

    /// Steps over one side of `? :` that could not be worked out.
    fn skip_to_colon(&mut self) -> Result<(), String> {
        let (mut depth, mut inner) = (0usize, 0usize);
        while let Some(t) = self.peek() {
            match t {
                Tok::Op("(" | "[") => depth += 1,
                Tok::Op(")" | "]" | ",") if depth == 0 => break,
                Tok::Op(")" | "]") => depth -= 1,
                Tok::Op("?") if depth == 0 => inner += 1,
                Tok::Op(":") if depth == 0 && inner == 0 => break,
                Tok::Op(":") if depth == 0 => inner -= 1,
                Tok::Op(";") => break,
                _ => {}
            }
            self.at += 1;
        }
        Ok(())
    }

    /// `x = 2`, for an `x` that exists.
    fn at_assignment(&self) -> bool {
        match (self.peek(), self.toks.get(self.at + 1)) {
            (Some(Tok::Name(n)), Some(Tok::Op("="))) => self.locals.contains_key(n),
            _ => false,
        }
    }

    /// `local x = 1; local y = 2`, or `if a then local x = 1 else ... endif`,
    /// up to the word that ends the group. Skipped parts change nothing.
    fn statements(&mut self, live: bool, out: &mut String) -> Result<(), String> {
        loop {
            while self.eat_op(";") {}
            match self.peek() {
                None => return Ok(()),
                Some(Tok::Name(n)) if matches!(n.as_str(), "else" | "elsif" | "endif") => {
                    return Ok(());
                }
                _ => {}
            }
            if self.eat_name("local") || self.eat_name("global") || self.at_assignment() {
                let Some(Tok::Name(name)) = self.peek().cloned() else {
                    return Err("bad variable name".into());
                };
                self.at += 1;
                self.expect("=")?;
                let v = self.value()?;
                if live {
                    self.locals.insert(name, v);
                }
            } else if self.eat_name("if") {
                let mut taken = false;
                loop {
                    let cond = self.value()?.truth();
                    if !self.eat_name("then") {
                        return Err("expected `then`".into());
                    }
                    self.statements(live && cond && !taken, out)?;
                    taken |= cond;
                    if !self.eat_name("elsif") {
                        break;
                    }
                }
                if self.eat_name("else") {
                    self.statements(live && !taken, out)?;
                }
                if !self.eat_name("endif") {
                    return Err("expected `endif`".into());
                }
            } else {
                let from = self.at;
                let v = self.value()?;
                if live {
                    out.push_str(&v.text());
                }
                if self.at == from {
                    return Err("unexpected text".into());
                }
            }
        }
    }

    fn or(&mut self) -> Result<Value, String> {
        let mut v = self.and()?;
        while self.eat_name("or") || self.eat_op("||") {
            let r = self.and()?;
            v = Value::Bool(v.truth() || r.truth());
        }
        Ok(v)
    }

    fn and(&mut self) -> Result<Value, String> {
        let mut v = self.not()?;
        while self.eat_name("and") || self.eat_op("&&") {
            let r = self.not()?;
            v = Value::Bool(v.truth() && r.truth());
        }
        Ok(v)
    }

    fn not(&mut self) -> Result<Value, String> {
        if self.eat_name("not") {
            return Ok(Value::Bool(!self.not()?.truth()));
        }
        self.compare()
    }

    fn compare(&mut self) -> Result<Value, String> {
        let a = self.sum()?;
        for (op, want) in [("=~", true), ("!~", false)] {
            if self.eat_op(op) {
                let Some(Tok::Regex(pattern)) = self.peek().cloned() else {
                    return Err("expected a /pattern/".into());
                };
                self.at += 1;
                if pattern.contains(|c: char| "\\^$.*+?()[]{}".contains(c)) {
                    return Err(format!("pattern /{pattern}/ is too rich"));
                }
                let text = a.text();
                return Ok(Value::Bool(pattern.split('|').any(|p| p == text) == want));
            }
        }
        for op in ["==", "!=", "<>", "<=", ">=", "<", ">"] {
            if self.eat_op(op) {
                let b = self.sum()?;
                let r = match (&a, &b) {
                    (Value::Str(x), Value::Str(y)) => match op {
                        "==" => x == y,
                        "!=" | "<>" => x != y,
                        _ => return Err("strings can only be compared for equality".into()),
                    },
                    // A word is never equal to a number.
                    (Value::Str(x), _) | (_, Value::Str(x))
                        if x.trim().parse::<f64>().is_err() && matches!(op, "==" | "!=" | "<>") =>
                    {
                        op != "=="
                    }
                    _ => {
                        let (x, y) = (a.num()?, b.num()?);
                        match op {
                            "==" => x == y,
                            "!=" | "<>" => x != y,
                            "<=" => x <= y,
                            ">=" => x >= y,
                            "<" => x < y,
                            _ => x > y,
                        }
                    }
                };
                return Ok(Value::Bool(r));
            }
        }
        Ok(a)
    }

    fn sum(&mut self) -> Result<Value, String> {
        let mut v = self.product()?;
        loop {
            if self.eat_op("+") {
                let r = self.product()?;
                v = match (&v, &r) {
                    (Value::Str(a), _) => Value::Str(format!("{a}{}", r.text())),
                    (_, Value::Str(b)) => Value::Str(format!("{}{b}", v.text())),
                    _ => Value::Num(v.num()? + r.num()?),
                };
            } else if self.eat_op("-") {
                let r = self.product()?;
                v = Value::Num(v.num()? - r.num()?);
            } else {
                return Ok(v);
            }
        }
    }

    fn product(&mut self) -> Result<Value, String> {
        let mut v = self.unary()?;
        loop {
            if self.eat_op("*") {
                v = Value::Num(v.num()? * self.unary()?.num()?);
            } else if self.eat_op("/") {
                let d = self.unary()?.num()?;
                if d == 0.0 {
                    return Err("division by zero".into());
                }
                v = Value::Num(v.num()? / d);
            } else if self.eat_op("%") {
                let d = self.unary()?.num()?;
                if d == 0.0 {
                    return Err("division by zero".into());
                }
                v = Value::Num(v.num()? % d);
            } else {
                return Ok(v);
            }
        }
    }

    fn unary(&mut self) -> Result<Value, String> {
        if self.eat_op("-") {
            return Ok(Value::Num(-self.unary()?.num()?));
        }
        if self.eat_op("+") {
            return Ok(Value::Num(self.unary()?.num()?));
        }
        self.primary()
    }

    fn primary(&mut self) -> Result<Value, String> {
        match self.peek().cloned() {
            Some(Tok::Num(n)) => {
                self.at += 1;
                Ok(Value::Num(n))
            }
            Some(Tok::Str(s)) => {
                self.at += 1;
                Ok(Value::Str(s))
            }
            Some(Tok::Op("(")) => {
                self.at += 1;
                let v = self.value()?;
                if self.eat_op(")") {
                    return Ok(v);
                }
                let mut list = vec![v];
                while self.eat_op(",") {
                    list.push(self.value()?);
                }
                self.expect(")")?;
                Ok(Value::List(list))
            }
            Some(Tok::Name(name)) => {
                self.at += 1;
                if self.eat_op("(") {
                    let mut args = vec![self.value()?];
                    while self.eat_op(",") {
                        args.push(self.value()?);
                    }
                    self.expect(")")?;
                    return call(&name, &args);
                }
                let index = if self.eat_op("[") {
                    let i = self.value()?.num()?;
                    self.expect("]")?;
                    if i < 0.0 {
                        return Err(format!("negative index in `{name}`"));
                    }
                    Some(i as usize)
                } else {
                    None
                };
                self.lookup(&name, index)
            }
            _ => Err("expected a value".into()),
        }
    }

    fn lookup(&self, name: &str, index: Option<usize>) -> Result<Value, String> {
        if index.is_none()
            && let Some(v) = self.locals.get(name)
        {
            return Ok(v.clone());
        }
        if let (Some(i), Some(Value::List(list))) = (index, self.locals.get(name)) {
            let v = list.get(i).cloned();
            return v.ok_or_else(|| format!("`{name}` has no item {i}"));
        }
        match name {
            "true" => return Ok(Value::Bool(true)),
            "false" => return Ok(Value::Bool(false)),
            _ => {}
        }
        self.vars
            .get(name, index)
            .map(|s| Value::from_text(&s))
            .ok_or_else(|| format!("unknown setting `{name}`"))
    }
}

fn call(name: &str, args: &[Value]) -> Result<Value, String> {
    if name == "one_of" {
        let (what, list) = args.split_first().ok_or("`one_of` needs values")?;
        let what = what.text();
        return Ok(Value::Bool(list.iter().any(|v| v.text() == what)));
    }
    let nums = args.iter().map(Value::num).collect::<Result<Vec<_>, _>>()?;
    let one = || match nums.as_slice() {
        [x] => Ok(*x),
        _ => Err(format!("`{name}` takes one value")),
    };
    let v = match name {
        "min" => nums.iter().copied().fold(f64::INFINITY, f64::min),
        "max" => nums.iter().copied().fold(f64::NEG_INFINITY, f64::max),
        "int" => one()?.trunc(),
        "abs" => one()?.abs(),
        "round" => one()?.round(),
        "ceil" => one()?.ceil(),
        "floor" => one()?.floor(),
        _ => return Err(format!("unknown function `{name}`")),
    };
    if !v.is_finite() {
        return Err(format!("`{name}` needs at least one value"));
    }
    Ok(Value::Num(v))
}

fn eval(expr: &str, vars: &dyn Vars, locals: &HashMap<String, Value>) -> Result<Value, String> {
    let mut p = Parser {
        toks: tokens(expr)?,
        at: 0,
        vars,
        locals: locals.clone(),
    };
    let v = p.value()?;
    if p.at != p.toks.len() {
        return Err("unexpected text after the value".into());
    }
    Ok(v)
}

/// Runs a brace that holds statements of its own (see [`Parser::statements`]).
fn run(text: &str, vars: &dyn Vars, locals: &mut HashMap<String, Value>) -> Result<String, String> {
    let mut p = Parser {
        toks: tokens(text)?,
        at: 0,
        vars,
        locals: std::mem::take(locals),
    };
    let mut out = String::new();
    let done = p.statements(true, &mut out);
    let rest = p.at != p.toks.len();
    *locals = p.locals;
    done?;
    if rest {
        return Err("unexpected text after the value".into());
    }
    Ok(out)
}

/// Whether a brace holds several statements, not one value or one `if`.
fn is_group(inner: &str) -> bool {
    inner.contains(';')
        || inner
            .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
            .any(|w| w == "then")
        || is_assignment(inner)
}

/// `x = 2`, without `local`.
fn is_assignment(inner: &str) -> bool {
    let name = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let rest = inner.trim_start_matches(name);
    let rest = rest.trim_start();
    rest.len() < inner.len()
        && rest.starts_with('=')
        && !rest.starts_with("==")
        && !rest.starts_with("=~")
}

/// Finds the end of a bracket that may contain nested ones of the same kind.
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

/// Where we are in `{if}` blocks: whether a branch was already taken,
/// whether the current branch prints, and whether the enclosing one did.
struct Branch {
    taken: bool,
    live: bool,
    outer: bool,
}

/// `[name]` or `[name[index]]`: the old square-bracket form.
fn is_legacy(inner: &str) -> bool {
    let name_end = inner
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .unwrap_or(inner.len());
    if name_end == 0 || inner.as_bytes()[0].is_ascii_digit() {
        return false;
    }
    let rest = &inner[name_end..];
    rest.is_empty()
        || (rest.starts_with('[')
            && rest.ends_with(']')
            && rest[1..rest.len() - 1]
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_'))
}

pub fn expand(text: &str, vars: &dyn Vars) -> Result<String, String> {
    let mut out = String::with_capacity(text.len());
    let mut locals: HashMap<String, Value> = HashMap::new();
    let mut stack: Vec<Branch> = Vec::new();
    let live = |stack: &[Branch]| stack.last().is_none_or(|b| b.live);
    let mut rest = text;
    let fail = |what: &str, why: String| {
        Err(format!(
            "custom G-code uses `{what}`, which the Brixell engine cannot fill in ({why})"
        ))
    };
    while let Some(start) = rest.find(['[', '{']) {
        if live(&stack) {
            out.push_str(&rest[..start]);
        }
        let tail = &rest[start..];
        if let Some(after_open) = tail.strip_prefix('[') {
            let end = closing(tail, '[', ']');
            match end {
                Some(end) if is_legacy(&tail[1..end]) => {
                    if live(&stack) {
                        match eval(&tail[1..end], vars, &locals) {
                            Ok(v) => out.push_str(&v.text()),
                            Err(e) => return fail(&tail[..=end], e),
                        }
                    }
                    rest = &tail[end + 1..];
                }
                _ => {
                    // A plain bracket, such as in a comment.
                    if live(&stack) {
                        out.push('[');
                    }
                    rest = after_open;
                }
            }
            continue;
        }
        let Some(end) = closing(tail, '{', '}') else {
            return Err("unclosed `{` in custom G-code".into());
        };
        let whole = &tail[..=end];
        let inner = tail[1..end].trim();
        rest = &tail[end + 1..];
        let word_end = inner
            .find(|c: char| !c.is_ascii_alphabetic())
            .unwrap_or(inner.len());
        let (word, after) = inner.split_at(word_end);
        if is_group(inner) {
            if live(&stack) {
                match run(inner, vars, &mut locals) {
                    Ok(v) => out.push_str(&v),
                    Err(e) => return fail(whole, e),
                }
            }
            continue;
        }
        match word {
            "if" => {
                let outer = live(&stack);
                let cond = if outer {
                    match eval(after, vars, &locals) {
                        Ok(v) => v.truth(),
                        Err(e) => return fail(whole, e),
                    }
                } else {
                    false
                };
                stack.push(Branch {
                    taken: cond,
                    live: outer && cond,
                    outer,
                });
            }
            "elsif" => {
                let Some(b) = stack.last() else {
                    return fail(whole, "no matching if".into());
                };
                let (outer, taken) = (b.outer, b.taken);
                let cond = if outer && !taken {
                    match eval(after, vars, &locals) {
                        Ok(v) => v.truth(),
                        Err(e) => return fail(whole, e),
                    }
                } else {
                    false
                };
                let b = stack.last_mut().expect("checked above");
                b.live = outer && cond;
                b.taken |= cond;
            }
            "else" if after.trim().is_empty() => {
                let Some(b) = stack.last_mut() else {
                    return fail(whole, "no matching if".into());
                };
                b.live = b.outer && !b.taken;
                b.taken = true;
            }
            "endif" if after.trim().is_empty() => {
                if stack.pop().is_none() {
                    return fail(whole, "no matching if".into());
                }
            }
            "local" | "global" => {
                if !live(&stack) {
                    continue;
                }
                let Some((name, expr)) = after.split_once('=') else {
                    return fail(whole, "missing `=`".into());
                };
                let name = name.trim();
                if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                    return fail(whole, "bad variable name".into());
                }
                match eval(expr, vars, &locals) {
                    Ok(v) => {
                        locals.insert(name.to_string(), v);
                    }
                    Err(e) => return fail(whole, e),
                }
            }
            _ => {
                if live(&stack) {
                    match eval(inner, vars, &locals) {
                        Ok(v) => out.push_str(&v.text()),
                        Err(e) => return fail(whole, e),
                    }
                }
            }
        }
    }
    if !stack.is_empty() {
        return Err("custom G-code has an `{if}` without `{endif}`".into());
    }
    if live(&stack) {
        out.push_str(rest);
    }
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
            ("next_extruder", None) => Some("2".into()),
            ("flush_length", None) => Some("100".into()),
            ("filament_type", Some(0)) => Some("PLA".into()),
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
    fn does_maths_and_conditions() {
        assert_eq!(expand("{layer_num * 2 + 1}", &vars).unwrap(), "15");
        assert_eq!(expand("{flush_length / 3}", &vars).unwrap(), "33.33333");
        assert_eq!(
            expand(
                "{if layer_num > 10}A{elsif layer_num == 7}B{else}C{endif}",
                &vars
            )
            .unwrap(),
            "B"
        );
        assert_eq!(
            expand(
                "{if filament_type[0] == \"PLA\" and not (layer_num < 2)}M106{endif}",
                &vars
            )
            .unwrap(),
            "M106"
        );
        assert_eq!(
            expand("{if 0}{if 1}X{endif}{else}Y{endif}", &vars).unwrap(),
            "Y"
        );
    }

    #[test]
    fn runs_the_kobra_flush_macro() {
        let t = "T[next_extruder]\n{local loops_=max(1,int((flush_length + 39) / 40))}\n\
                 { if (loops_ > 2)}\n{ local loops_ = loops_ - 1}\n{endif}\n\
                 ; left {loops_} of {flush_length}";
        assert_eq!(expand(t, &vars).unwrap(), "T2\n\n\n\n\n; left 2 of 100");
    }

    #[test]
    fn chooses_matches_and_groups() {
        let run = |t: &str| expand(t, &vars).unwrap();
        assert_eq!(run("{layer_num > 5 ? 1 : 2}"), "1");
        assert_eq!(
            run("{(layer_num > 9 ? 1 : (layer_num == 7 ? 3 : 4)) + 1}"),
            "4"
        );
        // Only the chosen side has to be known.
        assert_eq!(run("{layer_num > 5 ? 1 : nothing[0]}"), "1");
        assert_eq!(run("{layer_num < 5 ? nothing : 2}"), "2");
        assert_eq!(
            run("{if filament_type[0] =~ /PETG|PLA/}A{else}B{endif}"),
            "A"
        );
        assert_eq!(run("{if filament_type[0] =~ /PLA-CF/}A{else}B{endif}"), "B");
        assert_eq!(run("{if filament_type[0] !~ /PLA/}A{else}B{endif}"), "B");
        assert_eq!(
            run("{if one_of(filament_type[0], \"TPU\", \"PLA\")}A{endif}"),
            "A"
        );
        assert_eq!(run("{ceil(flush_length / 80) * 5}"), "10");
        assert_eq!(run("{if filament_type[0] == 3}A{else}B{endif}"), "B");
        assert_eq!(run("{ local a = 1; local b = a + 1;}{a}{b}"), "12");
        assert_eq!(
            run("{if (0 <= layer_num && layer_num < 3) then local s=1 else local s=9 endif}{s}"),
            "9"
        );
        assert_eq!(run("{local t = (5, 6, 7)}{t[layer_num - 6]}"), "6");
        assert_eq!(run("{local n = 3}{ n = n - 1}{n}"), "2");
        assert!(expand("{local t = (5, 6)}{t[2]}", &vars).is_err());
        assert!(expand("{unknown = 1}", &vars).is_err());
        assert!(expand("{if filament_type[0] =~ /P.A/}A{endif}", &vars).is_err());
    }

    #[test]
    fn plain_square_brackets_stay() {
        assert_eq!(
            expand("; see [1, 2] and [a b]", &vars).unwrap(),
            "; see [1, 2] and [a b]"
        );
    }

    #[test]
    fn refuses_what_it_cannot_fill() {
        assert!(expand("{if layer_num > 1}M106", &vars).is_err());
        assert!(expand("[unknown_thing]", &vars).is_err());
        assert!(expand("{oops", &vars).is_err());
        assert!(expand("{frobnicate(1)}", &vars).is_err());
    }
}

#[cfg(test)]
mod kobra {
    use super::*;

    #[test]
    fn kobra_change_filament_macro_expands() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../resources/profiles/anycubic-kobra-4/machine/Anycubic Kobra 4 0.4 nozzle.json"
        );
        let json: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let text = json["change_filament_gcode"].as_str().unwrap();
        let vars = |name: &str, _: Option<usize>| -> Option<String> {
            match name {
                "next_extruder" => Some("1".into()),
                "previous_extruder" => Some("0".into()),
                "flush_length" => Some("116.4".into()),
                "toolchange_z" => Some("0.6".into()),
                "x_after_toolchange" => Some("10".into()),
                "y_after_toolchange" => Some("20".into()),
                _ => None,
            }
        };
        let out = expand(text, &vars).unwrap();
        assert!(out.contains("\nT1\n"));
        assert!(out.contains("; 1 + 0 => 81.75"), "{out}");
    }
}
