//! What the window shows. Knows nothing about windows or files: it gets time,
//! clicks and news from the job, and draws. main.rs carries out what it asks.

use crate::art::{self, Art, Frame, LAYERS};
use crate::canvas::{Area, Canvas, Ink, Type};
use crate::os::{Choices, Found, Step};
use crate::words::Words;
use std::collections::HashMap;
use tiny_skia::{PathBuilder, Pixmap};

pub const WIDTH: f32 = 880.0;
pub const HEIGHT: f32 = 540.0;

const TITLE: Type = Type::new(44.0, 500.0, -0.04);
const LEAD: Type = Type::new(16.0, 400.0, -0.005);
const BUTTON: Type = Type::new(15.0, 550.0, -0.005);
const LABEL: Type = Type::new(14.5, 500.0, 0.0);
const SMALL: Type = Type::new(12.5, 400.0, 0.0);

/// The text column.
const LEFT: f32 = 470.0;
const COLUMN: f32 = 362.0;
/// The build plate and Brix, in window units. The plate has the size of #plate in art/index.html.
const PLATE: Area = Area::new(10.0, 212.0, 420.0, 300.0);
const BRIX: Area = Area::new(49.0, 104.0, 342.0, 342.0);

const ACCENT: Ink = Ink(0x25_63eb, 1.0);

struct Theme {
    back: Ink,
    text: Ink,
    quiet: Ink,
    card: Ink,
    track: Ink,
    pill: Ink,
    pill_text: Ink,
    hover: Ink,
    glow: Ink,
}

const DARK: Theme = Theme {
    back: Ink(0x16_1617, 1.0),
    text: Ink(0xed_edef, 1.0),
    quiet: Ink(0xa1_a1aa, 1.0),
    card: Ink(0xff_ffff, 0.05),
    track: Ink(0xff_ffff, 0.14),
    pill: Ink(0xf4_f4f5, 1.0),
    pill_text: Ink(0x18_181b, 1.0),
    hover: Ink(0xff_ffff, 0.09),
    glow: Ink(0x25_63eb, 0.26),
};
const LIGHT: Theme = Theme {
    back: Ink(0xf4_f4f6, 1.0),
    text: Ink(0x18_181b, 1.0),
    quiet: Ink(0x5c_5c66, 1.0),
    card: Ink(0xff_ffff, 0.8),
    track: Ink(0x18_181b, 0.16),
    pill: Ink(0x18_181b, 1.0),
    pill_text: Ink(0xff_ffff, 1.0),
    hover: Ink(0x18_181b, 0.07),
    glow: Ink(0x25_63eb, 0.15),
};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Install,
    Remove,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Screen {
    Welcome,
    /// Waiting for the person to close the app.
    Running,
    Busy,
    Done,
    Failed(String),
    /// The download of the setup itself is incomplete.
    Cut,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Id {
    Primary,
    Secondary,
    Shortcut,
    Files,
    Open,
    Folder,
    Wipe,
    Minimize,
    Close,
}

/// What a click asks of the program.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Act {
    Start,
    Cancel,
    PickFolder,
    Launch,
    Feedback,
    Download,
    Minimize,
    Close,
}

#[derive(Clone, Debug)]
pub struct Item {
    pub id: Id,
    pub area: Area,
    /// What a screen reader says.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub label: String,
    /// For switches: whether it is on.
    pub on: Option<bool>,
}

/// A picture ready to draw, kept while it stays on screen.
type Shown = Option<((&'static str, usize, u32), Pixmap)>;

#[derive(Clone, Copy)]
struct Clip {
    name: &'static str,
    since: f32,
}

pub struct View {
    pub mode: Mode,
    pub screen: Screen,
    pub words: &'static Words,
    pub version: String,
    pub found: Option<Found>,
    pub choices: Choices,
    pub open_after: bool,
    pub wipe: bool,
    pub can_pick_folder: bool,
    pub dark: bool,
    /// The person asked the system for less movement.
    pub still: bool,
    pub items: Vec<Item>,
    pub focus: Option<Id>,
    /// The focus ring only shows for people who use the keyboard.
    pub keyboard: bool,
    options: bool,
    hot: Option<Id>,
    pressed: Option<Id>,
    warmth: HashMap<Id, f32>,
    clock: f32,
    since: f32,
    options_open: f32,
    switches: HashMap<Id, f32>,
    step: Step,
    target: f32,
    shown: f32,
    art: Art,
    clip: Clip,
    before: Option<Clip>,
    back: Option<((u32, bool), Pixmap)>,
    bed: Shown,
    name: Shown,
    brix: Shown,
    brix_before: Shown,
}

fn ease(k: f32) -> f32 {
    1.0 - (1.0 - k.clamp(0.0, 1.0)).powi(4)
}

fn toward(value: &mut f32, target: f32, dt: f32, speed: f32) {
    *value += (target - *value) * (1.0 - (-dt * speed).exp());
    if (target - *value).abs() < 0.002 {
        *value = target;
    }
}

impl View {
    pub fn new(
        mode: Mode,
        words: &'static Words,
        version: String,
        found: Option<Found>,
        choices: Choices,
    ) -> Self {
        Self {
            mode,
            screen: Screen::Welcome,
            words,
            version,
            found,
            choices,
            open_after: true,
            wipe: false,
            can_pick_folder: false,
            dark: true,
            still: false,
            items: Vec::new(),
            focus: None,
            keyboard: false,
            options: false,
            hot: None,
            pressed: None,
            warmth: HashMap::new(),
            clock: 0.0,
            since: 0.0,
            options_open: 0.0,
            switches: HashMap::new(),
            step: Step::Prepare,
            target: 0.0,
            shown: 0.0,
            art: Art::load(),
            clip: Clip {
                name: "hello",
                since: -0.35,
            },
            before: None,
            back: None,
            bed: None,
            name: None,
            brix: None,
            brix_before: None,
        }
    }

    pub fn go(&mut self, screen: Screen) {
        if self.screen == screen {
            return;
        }
        let clip = match (&screen, self.mode) {
            (Screen::Busy, _) => "print",
            (Screen::Done, Mode::Install) => "cheer",
            (Screen::Done, Mode::Remove) => "hello",
            (Screen::Running | Screen::Failed(_) | Screen::Cut, _) => "worry",
            (Screen::Welcome, _) => "idle",
        };
        if screen == Screen::Busy {
            self.shown = 0.0;
            self.target = 0.0;
        }
        self.screen = screen;
        self.since = self.clock;
        self.focus = None;
        self.play(clip);
    }

    fn play(&mut self, name: &'static str) {
        if self.clip.name != name {
            self.before = Some(self.clip);
            self.clip = Clip {
                name,
                since: self.clock,
            };
        }
    }

    pub fn progress(&mut self, step: Step, done: f32) {
        self.step = step;
        self.target = self.target.max(done);
    }

    /// The bar reached the end, so the next screen can come.
    pub fn caught_up(&self) -> bool {
        self.shown >= self.target.min(1.0) && self.target >= 1.0
    }

    /// Seconds since this screen came.
    pub fn waited(&self) -> f32 {
        self.clock - self.since
    }

    /// Seconds until the next picture is worth drawing.
    pub fn rest(&self) -> f32 {
        let busy = self.screen == Screen::Busy
            || self.waited() < 0.7
            || self.options_open != f32::from(self.options)
            || self.warmth.values().any(|v| *v > 0.0 && *v < 1.0)
            || self.switches.values().any(|v| *v > 0.0 && *v < 1.0);
        match (busy, self.still) {
            (true, _) => 1.0 / 60.0,
            (false, false) => 1.0 / 30.0,
            (false, true) => 0.25,
        }
    }

    pub fn tick(&mut self, dt: f32) {
        self.clock += dt;
        let dt = dt.min(0.1);
        toward(
            &mut self.options_open,
            f32::from(self.options),
            dt,
            if self.still { 99.0 } else { 13.0 },
        );
        for item in &self.items {
            let hot = self.hot == Some(item.id);
            toward(
                self.warmth.entry(item.id).or_default(),
                f32::from(hot),
                dt,
                18.0,
            );
            if let Some(on) = item.on {
                let on = f32::from(on);
                toward(self.switches.entry(item.id).or_insert(on), on, dt, 18.0);
            }
        }
        if self.screen == Screen::Busy {
            // At most this fast, so a quick computer still shows a print and not a flash.
            self.shown = (self.shown + dt * 1.1).min(self.target);
        }
        if !self.still {
            let t = self.clock - self.clip.since;
            let len = self.art.clip(self.clip.name).len() as f32 / self.art.fps;
            if matches!(self.clip.name, "hello" | "cheer") && t > len {
                self.play("idle");
            }
        }
        if self.before.is_some() && self.clock - self.clip.since > 0.14 {
            self.before = None;
        }
    }

    // ---- What the person does ----

    fn at(&self, point: (f32, f32)) -> Option<Id> {
        self.items
            .iter()
            .find(|i| i.area.holds(point))
            .map(|i| i.id)
    }

    /// True over something to click.
    pub fn hover(&mut self, point: Option<(f32, f32)>) -> bool {
        self.hot = point.and_then(|p| self.at(p));
        self.hot.is_some()
    }

    /// False when there is nothing there, which moves the window instead.
    pub fn press(&mut self, point: (f32, f32)) -> bool {
        self.keyboard = false;
        self.pressed = self.at(point);
        self.pressed.is_some()
    }

    pub fn release(&mut self, point: (f32, f32)) -> Option<Act> {
        let pressed = self.pressed.take()?;
        (self.at(point) == Some(pressed))
            .then(|| self.click(pressed))
            .flatten()
    }

    pub fn tab(&mut self, back: bool) {
        self.keyboard = true;
        let n = self.items.len();
        if n == 0 {
            return;
        }
        let now = self.items.iter().position(|i| Some(i.id) == self.focus);
        let next = match (now, back) {
            (None, false) => 0,
            (None, true) => n - 1,
            (Some(i), false) => (i + 1) % n,
            (Some(i), true) => (i + n - 1) % n,
        };
        self.focus = Some(self.items[next].id);
    }

    /// Enter goes ahead when nothing has the focus; the space bar needs it.
    pub fn key(&mut self, enter: bool) -> Option<Act> {
        match self.focus {
            Some(id) => self.click(id),
            // Removing is never one stray key away.
            None if enter
                && self.mode == Mode::Install
                && self.items.iter().any(|i| i.id == Id::Primary) =>
            {
                self.click(Id::Primary)
            }
            None => None,
        }
    }

    pub fn click(&mut self, id: Id) -> Option<Act> {
        match id {
            Id::Minimize => return Some(Act::Minimize),
            Id::Close => return Some(Act::Close),
            Id::Folder => return Some(Act::PickFolder),
            Id::Shortcut => self.choices.shortcut = !self.choices.shortcut,
            Id::Files => self.choices.files = !self.choices.files,
            Id::Open => self.open_after = !self.open_after,
            Id::Wipe => self.wipe = !self.wipe,
            Id::Primary => {
                return match (&self.screen, self.mode) {
                    (Screen::Welcome | Screen::Failed(_), _) => Some(Act::Start),
                    (Screen::Done, Mode::Install) => Some(Act::Launch),
                    (Screen::Done, Mode::Remove) => Some(Act::Close),
                    (Screen::Cut, _) => Some(Act::Download),
                    (Screen::Running, _) => Some(Act::Cancel),
                    (Screen::Busy, _) => None,
                };
            }
            Id::Secondary => match (&self.screen, self.mode) {
                (Screen::Welcome, Mode::Install) => self.options = !self.options,
                (Screen::Done, Mode::Remove) => return Some(Act::Feedback),
                _ => return Some(Act::Close),
            },
        }
        None
    }

    // ---- Drawing ----

    pub fn draw(&mut self, c: &mut Canvas) {
        let theme = if self.dark { &DARK } else { &LIGHT };
        self.items.clear();
        self.draw_back(c, theme);
        self.draw_stage(c);
        self.draw_column(c, theme);
        self.draw_window_buttons(c, theme);
        self.draw_focus(c, theme);
    }

    fn draw_back(&mut self, c: &mut Canvas, theme: &Theme) {
        let key = (c.scale.to_bits(), self.dark);
        if self
            .back
            .as_ref()
            .is_none_or(|(k, p)| *k != key || p.width() != c.pixels.width())
        {
            c.fill(
                Area::new(0.0, 0.0, WIDTH + 1.0, HEIGHT + 1.0),
                0.0,
                theme.back,
            );
            c.glow(Area::new(-260.0, 250.0, 980.0, 660.0), theme.glow);
            // A little noise hides the steps of such a slow gradient.
            let mut seed = 0x9e37_79b9u32;
            for p in c.pixels.data_mut().as_chunks_mut::<4>().0 {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                let n = (seed & 1) as u8;
                p[..3].iter_mut().for_each(|v| *v = v.saturating_add(n));
            }
            self.back = Some((key, c.pixels.clone()));
        } else if let Some((_, back)) = &self.back {
            c.pixels.data_mut().copy_from_slice(back.data());
        }
    }

    /// Which picture of a clip shows now.
    fn frame(&self, clip: Clip) -> usize {
        let n = self.art.clip(clip.name).len().max(1);
        if self.still {
            return 0;
        }
        let i = ((self.clock - clip.since).max(0.0) * self.art.fps) as usize;
        match clip.name {
            // There and back, so the end meets the start.
            "print" | "worry" => {
                let i = i % (n * 2);
                if i < n { i } else { n * 2 - 1 - i }
            }
            // A breath, then a pause.
            "idle" => {
                let i = i % (n + 45);
                if i < n { i } else { 0 }
            }
            _ => i.min(n - 1),
        }
    }

    /// Layers of the name on the plate, 0..LAYERS; removing takes them off again.
    fn printed(&self) -> f32 {
        let k = match (&self.screen, self.mode) {
            (Screen::Busy, _) => self.shown,
            (Screen::Done, _) => 1.0,
            _ => 0.0,
        };
        (if self.mode == Mode::Install {
            k
        } else {
            1.0 - k
        }) * LAYERS as f32
    }

    fn draw_stage(&mut self, c: &mut Canvas) {
        let scale = c.scale;
        let px = |v: f32| (v * scale).round() as u32;
        // Everything comes up from below when the window opens.
        let intro = if self.still {
            1.0
        } else {
            ease(self.clock / 0.6)
        };
        let printed = self.printed();
        let layer = (printed.round() as usize).min(LAYERS);

        let bed = self.art.clip("bed").first().copied();
        let name = self.art.clip("name").get(layer).copied();
        let rise = (1.0 - intro) * 26.0;
        c.glow(
            Area::new(
                PLATE.x + 20.0,
                PLATE.y + 212.0 + rise,
                PLATE.w - 40.0,
                100.0,
            ),
            Ink(0, 0.42 * intro),
        );
        for (slot, frame, key) in [
            (&mut self.bed, bed, ("bed", 0)),
            (&mut self.name, name, ("name", layer)),
        ] {
            if let Some(p) = keep(slot, frame, key, px(PLATE.w), px(PLATE.h)) {
                c.picture(p, PLATE.x, PLATE.y + rise, intro);
            }
        }

        let index = self.frame(self.clip);
        let frame = self.art.clip(self.clip.name).get(index).copied();
        let brix_in = if self.still {
            1.0
        } else {
            ease((self.clock - 0.08) / 0.6)
        };
        let y = BRIX.y - (1.0 - brix_in) * 46.0;
        c.glow(
            Area::new(BRIX.x + 78.0, PLATE.y + 118.0, BRIX.w - 156.0, 40.0),
            Ink(0, 0.6 * brix_in),
        );
        let cross = if self.still {
            1.0
        } else {
            ((self.clock - self.clip.since) / 0.12).clamp(0.0, 1.0)
        };
        if let Some(before) = self.before.filter(|_| cross < 1.0) {
            let i = self.frame(before);
            let old = self.art.clip(before.name).get(i).copied();
            if let Some(p) = keep(
                &mut self.brix_before,
                old,
                (before.name, i),
                px(BRIX.w),
                px(BRIX.h),
            ) {
                c.picture(p, BRIX.x, y, 1.0);
            }
        }
        if let Some(p) = keep(
            &mut self.brix,
            frame,
            (self.clip.name, index),
            px(BRIX.w),
            px(BRIX.h),
        ) {
            c.picture(
                p,
                BRIX.x,
                y,
                brix_in * if self.before.is_some() { cross } else { 1.0 },
            );
        }
        if self.screen == Screen::Busy
            && let Some(frame) = frame
        {
            let tip = (BRIX.x + frame.tip.0 * BRIX.w, y + frame.tip.1 * BRIX.h);
            self.draw_strand(c, tip, printed);
        }
    }

    /// The filament from the nozzle on his head to the layer in progress.
    fn draw_strand(&self, c: &mut Canvas, tip: (f32, f32), printed: f32) {
        let Some(ends) = self.art.land.get((printed as usize).min(LAYERS)) else {
            return;
        };
        let t = self.waited();
        let sweep = if self.still {
            0.5
        } else {
            0.5 - 0.5 * (t * 4.6).cos()
        };
        let land = (
            PLATE.x + ends[0] + (ends[2] - ends[0]) * sweep,
            PLATE.y + ends[1] + (ends[3] - ends[1]) * sweep,
        );
        // Flows out at the start and lets go at the end.
        let out = if self.still { 1.0 } else { ease(t / 0.35) };
        let sway = (t * 5.2).sin() * 9.0;
        // Around his side, never over his face.
        let a = (tip.0 + 150.0 + sway, tip.1 - 84.0);
        let b = (land.0.max(BRIX.x + 236.0) + 96.0 - sway, land.1 - 150.0);
        let curve = |s: f32| {
            let r = 1.0 - s;
            let mix = |p: f32, q: f32, u: f32, v: f32| {
                r * r * r * p + 3.0 * r * r * s * q + 3.0 * r * s * s * u + s * s * s * v
            };
            (mix(tip.0, a.0, b.0, land.0), mix(tip.1, a.1, b.1, land.1))
        };
        let mut p = PathBuilder::new();
        p.move_to(tip.0, tip.1);
        for i in 1..=40 {
            let (x, y) = curve(i as f32 / 40.0 * out);
            p.line_to(x, y);
        }
        if let Some(path) = p.finish() {
            c.stroke(&path, 5.0, Ink(0x1f_4fc4, 1.0));
            c.stroke(&path, 3.4, Ink(0x5b_91ff, 1.0));
            c.stroke(&path, 1.1, Ink(0xc4_d8ff, 0.8));
        }
        if out > 0.95 {
            c.glow(
                Area::new(land.0, land.1, 0.0, 0.0).grown(17.0),
                Ink(0xbf_d6ff, 0.75),
            );
            c.fill(
                Area::new(land.0, land.1, 0.0, 0.0).grown(2.6),
                2.6,
                Ink(0xff_ffff, 0.95),
            );
        }
    }

    fn title_and_lead(&self) -> (&'static str, String) {
        let w = self.words;
        match (&self.screen, self.mode) {
            (Screen::Welcome, Mode::Install) => match &self.found {
                None => (w.hello, w.hello_text.into()),
                Some(Found {
                    version: Some(old), ..
                }) if *old != self.version => (
                    w.update,
                    w.update_text
                        .replace("{old}", old)
                        .replace("{new}", &self.version),
                ),
                Some(_) => (w.again, w.again_text.into()),
            },
            (Screen::Welcome, Mode::Remove) => (w.remove, w.remove_text.into()),
            (Screen::Running, _) => (w.running, w.running_text.into()),
            (Screen::Busy, mode) => {
                let step = match self.step {
                    Step::Prepare => w.step_prepare,
                    Step::Copy => w.step_copy,
                    Step::WebView => w.step_webview,
                    Step::Finish => w.step_finish,
                    Step::Remove => w.step_remove,
                };
                (
                    if mode == Mode::Install {
                        w.installing
                    } else {
                        w.removing
                    },
                    step.into(),
                )
            }
            (Screen::Done, Mode::Install) => (
                w.done,
                if self.open_after {
                    w.done_opening
                } else {
                    w.done_text
                }
                .into(),
            ),
            (Screen::Done, Mode::Remove) => (w.removed, w.removed_text.into()),
            (Screen::Failed(why), mode) => (
                if mode == Mode::Install {
                    w.failed
                } else {
                    w.failed_remove
                },
                format!("{} {why}", w.failed_text),
            ),
            (Screen::Cut, _) => (w.failed, w.cut_text.into()),
        }
    }

    /// Everything on screen in words, for people who listen to it.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn spoken(&self) -> String {
        let (title, lead) = self.title_and_lead();
        format!("{title}. {lead}")
    }

    fn buttons(&self) -> (Option<&'static str>, Option<&'static str>) {
        let w = self.words;
        match (&self.screen, self.mode) {
            (Screen::Welcome, Mode::Install) => {
                let go = match &self.found {
                    None => w.install,
                    Some(f) if f.version.as_ref().is_some_and(|v| *v != self.version) => {
                        w.update_button
                    }
                    Some(_) => w.again_button,
                };
                (Some(go), Some(w.options))
            }
            (Screen::Welcome, Mode::Remove) => (Some(w.remove_button), Some(w.keep)),
            (Screen::Running, _) => (Some(w.cancel), None),
            (Screen::Busy, _) => (None, None),
            (Screen::Done, Mode::Install) if self.open_after => (None, None),
            (Screen::Done, Mode::Install) => (Some(w.open), Some(w.close)),
            (Screen::Done, Mode::Remove) => (Some(w.close), Some(w.feedback)),
            (Screen::Failed(_), _) => (Some(w.retry), Some(w.close)),
            (Screen::Cut, _) => (Some(w.download), Some(w.close)),
        }
    }

    fn rows(&self) -> Vec<(Id, &'static str, Option<&'static str>, bool)> {
        let w = self.words;
        match (&self.screen, self.mode) {
            (Screen::Welcome, Mode::Install) => vec![
                (Id::Shortcut, w.option_shortcut, None, self.choices.shortcut),
                (
                    Id::Files,
                    w.option_files,
                    Some(w.option_files_text),
                    self.choices.files,
                ),
                (Id::Open, w.option_open, None, self.open_after),
            ],
            (Screen::Welcome, Mode::Remove) => {
                vec![(Id::Wipe, w.wipe, Some(w.wipe_text), self.wipe)]
            }
            _ => Vec::new(),
        }
    }

    fn draw_column(&mut self, c: &mut Canvas, theme: &Theme) {
        let (title, lead) = self.title_and_lead();
        let titles = c.wrap(title, TITLE, COLUMN + 20.0);
        let mut leads = c.wrap(&lead, LEAD, COLUMN);
        if leads.len() > 6 {
            leads.truncate(6);
            leads[5].push('…');
        }
        let rows = self.rows();
        let folder = self.can_pick_folder && self.found.is_none() && self.mode == Mode::Install;
        let open = if self.mode == Mode::Install {
            self.options_open
        } else {
            1.0
        };
        let mut card = rows
            .iter()
            .map(|r| if r.2.is_some() { 58.0 } else { 46.0 })
            .sum::<f32>();
        if folder && !rows.is_empty() {
            card += 58.0;
        }
        if card > 0.0 {
            card += 12.0;
        }
        let (primary, secondary) = self.buttons();

        let busy = self.screen == Screen::Busy;
        let title_h = titles.len() as f32 * 46.0;
        let lead_h = leads.len() as f32 * 25.0;
        let buttons_h = if primary.is_some() { 28.0 + 48.0 } else { 0.0 };
        let bar_h = if busy { 34.0 } else { 0.0 };
        let gap = if card > 0.0 { 22.0 * open } else { 0.0 };
        let total = title_h + 14.0 + lead_h + bar_h + gap + card * open + buttons_h;
        let mut y = ((HEIGHT - total) / 2.0 + 6.0).round();

        // Words slide in from the right, one line after the other.
        let since = self.waited();
        let still = self.still;
        let enter = |i: f32| {
            if still {
                1.0
            } else {
                ease((since - 0.05 - i * 0.045) / 0.42)
            }
        };
        let slide = |i: f32| LEFT + (1.0 - enter(i)) * 26.0;

        for (i, line) in titles.iter().enumerate() {
            c.text(
                line,
                slide(i as f32) - 2.0,
                y + 37.0,
                TITLE,
                theme.text.fade(enter(i as f32)),
            );
            y += 46.0;
        }
        y += 14.0;
        for (i, line) in leads.iter().enumerate() {
            c.text(
                line,
                slide(2.0 + i as f32 * 0.5),
                y + 17.0,
                LEAD,
                theme.quiet.fade(enter(2.0 + i as f32 * 0.5)),
            );
            if busy && i == 0 {
                let percent = format!("{}%", (self.shown * 100.0).round());
                let w = c.width(&percent, LEAD);
                c.text(
                    &percent,
                    LEFT + COLUMN - w,
                    y + 17.0,
                    LEAD,
                    theme.text.fade(enter(2.0)),
                );
            }
            y += 25.0;
        }
        if busy {
            let a = Area::new(LEFT, y + 18.0, COLUMN, 6.0);
            c.fill(a, 3.0, theme.track.fade(enter(2.0)));
            if self.shown > 0.0 {
                c.fill(
                    Area::new(a.x, a.y, (COLUMN * self.shown).max(6.0), 6.0),
                    3.0,
                    ACCENT.mix(Ink(0x5b_91ff, 1.0), 0.35),
                );
            }
            y += bar_h;
        }
        y += gap;
        if card > 0.0 && open > 0.02 {
            self.draw_card(
                c,
                theme,
                &rows,
                folder,
                Area::new(LEFT, y, COLUMN, card * open),
                enter(3.0) * open,
            );
        }
        y += card * open;

        let Some(primary) = primary else { return };
        y += 28.0;
        let k = enter(4.0);
        let x = slide(4.0);
        let w = (c.width(primary, BUTTON) + 48.0).max(112.0);
        self.pill(c, theme, Id::Primary, primary, Area::new(x, y, w, 48.0), k);
        if let Some(label) = secondary {
            let options = label == self.words.options;
            let w2 = c.width(label, BUTTON) + if options { 62.0 } else { 40.0 };
            let a = Area::new(x + w + 8.0, y, w2, 48.0);
            self.pill(c, theme, Id::Secondary, label, a, k);
            if options {
                // A chevron that turns over as the options open.
                let (cx, cy, d) = (
                    a.x + w2 - 26.0,
                    a.y + 24.0,
                    2.6 * (1.0 - 2.0 * self.options_open),
                );
                c.lines(
                    &[(cx - 5.0, cy - d), (cx, cy + d), (cx + 5.0, cy - d)],
                    1.7,
                    theme.text.fade(k * 0.8),
                );
            }
        }
    }

    fn pill(&mut self, c: &mut Canvas, theme: &Theme, id: Id, label: &str, a: Area, k: f32) {
        let strong = id == Id::Primary;
        let warm = self.warmth.get(&id).copied().unwrap_or(0.0);
        let down = self.pressed == Some(id);
        let drawn = a.grown(if down { -1.2 } else { 0.0 });
        let ink = if strong {
            c.fill(drawn, 24.0, theme.pill.mix(theme.back, warm * 0.12).fade(k));
            theme.pill_text
        } else {
            c.fill(drawn, 24.0, theme.hover.fade(warm * k));
            theme.text
        };
        let w = c.width(label, BUTTON);
        let x = if strong || label != self.words.options {
            a.x + (a.w - w) / 2.0
        } else {
            a.x + 20.0
        };
        c.text(label, x, a.y + 29.3, BUTTON, ink.fade(k));
        self.item(id, a, label, None);
    }

    fn draw_card(
        &mut self,
        c: &mut Canvas,
        theme: &Theme,
        rows: &[(Id, &'static str, Option<&'static str>, bool)],
        folder: bool,
        a: Area,
        k: f32,
    ) {
        c.fill(a, 18.0, theme.card.fade(k));
        // Rows appear once the card is tall enough for them.
        let bottom = a.y + a.h;
        let mut y = a.y + 6.0;
        for &(id, label, detail, on) in rows {
            let h = if detail.is_some() { 58.0 } else { 46.0 };
            let k = k * ((bottom - y - h * 0.6) / 20.0).clamp(0.0, 1.0);
            let row = Area::new(a.x + 6.0, y, a.w - 12.0, h);
            let warm = self.warmth.get(&id).copied().unwrap_or(0.0);
            c.fill(row, 13.0, theme.hover.fade(warm * k * 0.6));
            let base = if detail.is_some() { y + 25.0 } else { y + 28.0 };
            c.text(label, a.x + 18.0, base, LABEL, theme.text.fade(k));
            if let Some(detail) = detail {
                c.text(detail, a.x + 18.0, base + 18.5, SMALL, theme.quiet.fade(k));
            }
            let slide = self.switches.get(&id).copied().unwrap_or(f32::from(on));
            let s = Area::new(a.x + a.w - 58.0, y + h / 2.0 - 12.0, 40.0, 24.0);
            c.fill(s, 12.0, theme.track.mix(ACCENT, slide).fade(k));
            c.fill(
                Area::new(s.x + 3.0 + 16.0 * slide, s.y + 3.0, 18.0, 18.0),
                9.0,
                Ink(0xff_ffff, k),
            );
            if k > 0.5 {
                self.item(id, row, label, Some(on));
            }
            y += h;
        }
        if folder {
            let k = k * ((bottom - y - 34.0) / 20.0).clamp(0.0, 1.0);
            let w = self.words;
            c.text(w.folder, a.x + 18.0, y + 25.0, LABEL, theme.text.fade(k));
            let change = c.width(w.folder_change, LABEL) + 28.0;
            let path = c.squeeze(
                &self.choices.dir.display().to_string(),
                SMALL,
                a.w - change - 48.0,
            );
            c.text(&path, a.x + 18.0, y + 43.5, SMALL, theme.quiet.fade(k));
            let b = Area::new(a.x + a.w - change - 18.0, y + 13.0, change, 32.0);
            let warm = self.warmth.get(&Id::Folder).copied().unwrap_or(0.0);
            c.fill(b, 16.0, theme.hover.fade(k * (0.75 + warm * 0.7)));
            c.text(
                w.folder_change,
                b.x + 14.0,
                b.y + 21.0,
                LABEL,
                theme.text.fade(k),
            );
            if k > 0.5 {
                self.item(
                    Id::Folder,
                    b,
                    &format!("{}: {}", w.folder_change, w.folder),
                    None,
                );
            }
        }
    }

    fn draw_window_buttons(&mut self, c: &mut Canvas, theme: &Theme) {
        for (id, x, label) in [
            (Id::Minimize, WIDTH - 88.0, self.words.minimize),
            (Id::Close, WIDTH - 48.0, self.words.close),
        ] {
            // Once it starts it goes to the end; closing halfway would leave pieces behind.
            if id == Id::Close && self.screen == Screen::Busy {
                continue;
            }
            let a = Area::new(x, 12.0, 36.0, 36.0);
            let warm = self.warmth.get(&id).copied().unwrap_or(0.0);
            c.fill(a, 18.0, theme.hover.fade(warm));
            let (cx, cy, ink) = (x + 18.0, 30.0, theme.quiet.mix(theme.text, warm));
            if id == Id::Close {
                c.lines(&[(cx - 4.5, cy - 4.5), (cx + 4.5, cy + 4.5)], 1.6, ink);
                c.lines(&[(cx + 4.5, cy - 4.5), (cx - 4.5, cy + 4.5)], 1.6, ink);
            } else {
                c.lines(&[(cx - 5.0, cy), (cx + 5.0, cy)], 1.6, ink);
            }
            self.item(id, a, label, None);
        }
    }

    fn draw_focus(&self, c: &mut Canvas, theme: &Theme) {
        if !self.keyboard {
            return;
        }
        if let Some(item) = self.items.iter().find(|i| Some(i.id) == self.focus) {
            let ring = if self.dark {
                Ink(0x6e_a0ff, 1.0)
            } else {
                ACCENT
            };
            let r = if item.on.is_some() {
                13.0
            } else {
                item.area.h / 2.0 + 3.0
            };
            let _ = theme;
            c.outline(
                item.area.grown(if item.on.is_some() { 0.0 } else { 3.0 }),
                r,
                2.0,
                ring,
            );
        }
    }

    fn item(&mut self, id: Id, area: Area, label: &str, on: Option<bool>) {
        self.items.push(Item {
            id,
            area,
            label: label.to_owned(),
            on,
        });
    }
}

/// The picture in `slot`, decoded again only when it changes.
fn keep<'a>(
    slot: &'a mut Shown,
    frame: Option<Frame>,
    (name, i): (&'static str, usize),
    w: u32,
    h: u32,
) -> Option<&'a Pixmap> {
    let key = (name, i, w);
    if slot.as_ref().is_none_or(|(k, _)| *k != key) {
        *slot = art::decode(frame?, w, h).map(|p| (key, p));
    }
    slot.as_ref().map(|(_, p)| p)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::words::{Lang, words};
    use std::path::PathBuf;

    fn view(mode: Mode, lang: Lang, found: Option<Found>) -> View {
        let dir = PathBuf::from("C:\\Users\\gustavo\\AppData\\Local\\Brixell Slicer");
        let mut v = View::new(
            mode,
            words(lang),
            "0.5.0".into(),
            found,
            Choices {
                dir,
                shortcut: true,
                files: true,
            },
        );
        v.can_pick_folder = true;
        v
    }

    fn settle(v: &mut View, c: &mut Canvas) {
        for _ in 0..25 {
            v.tick(0.1);
        }
        v.draw(c);
        for _ in 0..25 {
            v.tick(0.1);
        }
        v.draw(c);
    }

    fn click(v: &mut View, id: Id) -> Option<Act> {
        let a = v.items.iter().find(|i| i.id == id).unwrap().area;
        let at = (a.x + a.w / 2.0, a.y + a.h / 2.0);
        assert!(v.press(at));
        v.release(at)
    }

    #[test]
    fn one_click_installs_and_the_options_stay_folded() {
        let mut c = Canvas::new(880, 540, 1.0).unwrap();
        let mut v = view(Mode::Install, Lang::Pt, None);
        settle(&mut v, &mut c);
        assert!(!v.items.iter().any(|i| i.id == Id::Shortcut));
        assert_eq!(click(&mut v, Id::Primary), Some(Act::Start));
        assert_eq!(click(&mut v, Id::Secondary), None);
        settle(&mut v, &mut c);
        assert_eq!(click(&mut v, Id::Shortcut), None);
        assert!(!v.choices.shortcut);
        assert_eq!(click(&mut v, Id::Folder), Some(Act::PickFolder));
    }

    #[test]
    fn enter_never_removes_by_accident() {
        let mut c = Canvas::new(880, 540, 1.0).unwrap();
        let mut v = view(Mode::Remove, Lang::Pt, None);
        settle(&mut v, &mut c);
        assert_eq!(v.key(true), None);
        assert!(!v.wipe);
        assert_eq!(click(&mut v, Id::Wipe), None);
        assert!(v.wipe);
        assert_eq!(click(&mut v, Id::Secondary), Some(Act::Close));
    }

    #[test]
    fn no_way_out_halfway() {
        let mut c = Canvas::new(880, 540, 1.0).unwrap();
        let mut v = view(Mode::Install, Lang::En, None);
        v.go(Screen::Busy);
        v.progress(Step::Copy, 1.0);
        v.progress(Step::Finish, 0.5);
        settle(&mut v, &mut c);
        assert!(v.caught_up());
        assert!(!v.items.iter().any(|i| i.id == Id::Close));
    }

    /// Every screen in both languages: nothing overlaps or leaves the window.
    /// With SETUP_SHOTS=<folder> it also saves the pictures.
    #[test]
    fn everything_fits() {
        let shots = std::env::var_os("SETUP_SHOTS").map(PathBuf::from);
        let scale = if shots.is_some() { 2.0 } else { 1.0 };
        let mut c = Canvas::new((WIDTH * scale) as u32, (HEIGHT * scale) as u32, scale).unwrap();
        let old = Found {
            dir: PathBuf::new(),
            version: Some("0.3.0".into()),
            shortcut: true,
        };
        let why = "Acesso negado. (os error 5) ".repeat(9);
        for (lang, dark) in [(Lang::Pt, true), (Lang::En, false)] {
            let cases: [(&str, Mode, Screen, Option<Found>, bool); 12] = [
                ("1-hello", Mode::Install, Screen::Welcome, None, false),
                ("2-options", Mode::Install, Screen::Welcome, None, true),
                (
                    "3-update",
                    Mode::Install,
                    Screen::Welcome,
                    Some(old.clone()),
                    true,
                ),
                ("4-running", Mode::Install, Screen::Running, None, false),
                ("5-busy", Mode::Install, Screen::Busy, None, false),
                ("6-done", Mode::Install, Screen::Done, None, false),
                (
                    "7-failed",
                    Mode::Install,
                    Screen::Failed(why.clone()),
                    None,
                    false,
                ),
                ("8-cut", Mode::Install, Screen::Cut, None, false),
                ("9-remove", Mode::Remove, Screen::Welcome, None, false),
                ("10-removing", Mode::Remove, Screen::Busy, None, false),
                ("11-removed", Mode::Remove, Screen::Done, None, false),
                (
                    "12-failed",
                    Mode::Remove,
                    Screen::Failed("Acesso negado.".into()),
                    None,
                    false,
                ),
            ];
            for (name, mode, screen, found, options) in cases {
                let mut v = view(mode, lang, found);
                v.dark = dark;
                v.options = options;
                v.open_after = false;
                v.go(screen);
                v.progress(
                    if mode == Mode::Install {
                        Step::Copy
                    } else {
                        Step::Remove
                    },
                    0.55,
                );
                settle(&mut v, &mut c);
                for (_, label, detail, _) in v.rows() {
                    let widest = c
                        .width(label, LABEL)
                        .max(detail.map_or(0.0, |d| c.width(d, SMALL)));
                    assert!(widest <= COLUMN - 18.0 - 70.0, "{label}");
                }
                for (i, a) in v.items.iter().enumerate() {
                    let r = a.area;
                    assert!(
                        r.x >= 0.0
                            && r.y >= 0.0
                            && r.x + r.w <= WIDTH - 10.0
                            && r.y + r.h <= HEIGHT - 10.0,
                        "{name} {lang:?}: {a:?}"
                    );
                    for b in &v.items[i + 1..] {
                        let s = b.area;
                        let apart = r.x + r.w <= s.x
                            || s.x + s.w <= r.x
                            || r.y + r.h <= s.y
                            || s.y + s.h <= r.y;
                        assert!(apart, "{name} {lang:?}: {a:?} over {b:?}");
                    }
                }
                if let Some(dir) = &shots {
                    c.pixels
                        .save_png(dir.join(format!("{name}-{lang:?}.png")))
                        .unwrap();
                }
            }
        }
    }
}
