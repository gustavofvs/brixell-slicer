//! The window that installs Brixell, and the one that removes it. One small
//! program for both: with the app glued to its end (scripts/pack-setup.mjs) it
//! installs; without it, it is the uninstaller that stays next to the app.
//!
//!   Brixell-Slicer-Setup            opens the window
//!   Brixell-Slicer-Setup --silent   installs with the usual choices, no window
//!   brixell-uninstall --silent      removes, no window (never settings)

#![cfg_attr(windows, windows_subsystem = "windows")]
// macOS ships a .dmg; there this only has to compile for the checks.
#![cfg_attr(target_os = "macos", allow(dead_code))]

mod art;
mod canvas;
mod os;
mod payload;
#[cfg(windows)]
mod speak;
mod view;
mod words;

use canvas::Canvas;
use os::{Choices, Step};
use payload::Payload;
use std::num::NonZeroU32;
use std::path::PathBuf;
use std::process::ExitCode;
use std::rc::Rc;
use std::time::{Duration, Instant};
use view::{Act, HEIGHT, Mode, Screen, View, WIDTH};
use winit::application::ApplicationHandler;
use winit::dpi::LogicalSize;
use winit::event::{ElementState, MouseButton, WindowEvent};
use winit::event_loop::{ActiveEventLoop, ControlFlow, EventLoop, EventLoopProxy};
use winit::keyboard::{Key, NamedKey};
use winit::window::{CursorIcon, Theme, Window, WindowId};
use words::{Lang, words};

const SITE: &str = "https://brixell.vercel.app";
const ISSUES: &str = "https://github.com/gustavofvs/brixell-slicer/issues/new";

/// News for the window from the other threads.
#[derive(Debug)]
enum News {
    Progress(Step, f32),
    Finished(Result<(), String>),
    Folder(Option<PathBuf>),
    #[cfg(windows)]
    Speak(accesskit_winit::Event),
}

#[cfg(windows)]
impl From<accesskit_winit::Event> for News {
    fn from(event: accesskit_winit::Event) -> Self {
        Self::Speak(event)
    }
}

struct App {
    view: View,
    payload: Option<Payload>,
    news: EventLoopProxy<News>,
    window: Option<Rc<Window>>,
    surface: Option<softbuffer::Surface<Rc<Window>, Rc<Window>>>,
    canvas: Option<Canvas>,
    #[cfg(windows)]
    speaker: Option<speak::Speaker>,
    pointer: (f32, f32),
    shift: bool,
    last: Instant,
    next: Instant,
    asked_running: Instant,
    finished: bool,
    launched: bool,
}

fn main() -> ExitCode {
    match start() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("Brixell setup: {err}");
            ExitCode::FAILURE
        }
    }
}

fn start() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    let has = |name: &str| args.iter().any(|a| a.eq_ignore_ascii_case(name));
    let silent = has("--silent") || has("/S");
    let me = std::env::current_exe()?;
    let payload = Payload::read(&me);
    let found = os::installed();

    // The uninstaller is told apart by its place, not only by what it lacks:
    // a setup that was cut while downloading lacks the app too.
    let from = args
        .iter()
        .position(|a| a == "--from")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from);
    let beside = me
        .parent()
        .filter(|dir| found.as_ref().is_some_and(|f| f.dir == *dir))
        .map(PathBuf::from);
    let remove = from.or(beside).filter(|_| matches!(payload, Ok(None)));

    #[cfg(windows)]
    if has("--forget-files") {
        os::forget_files();
        return Ok(());
    }
    if let Some(dir) = &remove {
        if silent {
            // On Windows the installer's own uninstaller does this, without a copy.
            return Ok(os::uninstall(dir, false, &|_, _| {})?);
        }
        if os::hand_over(dir)? {
            return Ok(());
        }
    }

    let choices = Choices {
        dir: remove
            .clone()
            .or(found.as_ref().map(|f| f.dir.clone()))
            .unwrap_or_else(os::default_dir),
        // Someone who threw the shortcut away does not want it back.
        shortcut: found.as_ref().is_none_or(|f| f.shortcut),
        files: true,
    };
    let payload = payload.ok().flatten();
    let window = os::can_show_window();
    if silent || (!window && remove.is_none()) {
        let payload = payload.ok_or("the file is incomplete, download it again")?;
        os::install(&payload, &choices, &|_, _| {})?;
        if !silent {
            // Opening the app says that it worked better than a message no one sees.
            os::launch(&choices.dir)?;
        }
        return Ok(());
    }
    if !window {
        return Err("no window can open here; run it again with --silent to remove Brixell".into());
    }

    let mode = if remove.is_some() {
        Mode::Remove
    } else {
        Mode::Install
    };
    let version = payload
        .as_ref()
        .map(|p| p.version.clone())
        .unwrap_or_default();
    let mut view = View::new(
        mode,
        words(Lang::of(&os::locale())),
        version,
        found,
        choices,
    );
    view.can_pick_folder = os::CAN_PICK_FOLDER;
    view.still = !os::animations();
    if mode == Mode::Install && payload.is_none() {
        view.go(Screen::Cut);
    }

    let events = EventLoop::<News>::with_user_event().build()?;
    let now = Instant::now();
    let mut app = App {
        view,
        payload,
        news: events.create_proxy(),
        window: None,
        surface: None,
        canvas: None,
        #[cfg(windows)]
        speaker: None,
        pointer: (-1.0, -1.0),
        shift: false,
        last: now,
        next: now,
        asked_running: now,
        finished: false,
        launched: false,
    };
    events.run_app(&mut app)?;
    Ok(())
}

impl App {
    fn open(&mut self, events: &ActiveEventLoop) -> Result<(), Box<dyn std::error::Error>> {
        let w = self.view.words;
        let title = if self.view.mode == Mode::Install {
            w.window_install
        } else {
            w.window_remove
        };
        let size = LogicalSize::new(f64::from(WIDTH), f64::from(HEIGHT));
        let mut look = Window::default_attributes()
            .with_title(title)
            .with_inner_size(size)
            .with_resizable(false)
            .with_decorations(false)
            // Shown after the first picture is ready, so it never flashes white.
            .with_visible(false);
        if let Some(screen) = events
            .primary_monitor()
            .or_else(|| events.available_monitors().next())
        {
            let (area, at) = (screen.size(), screen.position());
            let own = size.to_physical::<i32>(screen.scale_factor());
            look = look.with_position(winit::dpi::PhysicalPosition::new(
                at.x + (area.width as i32 - own.width) / 2,
                at.y + (area.height as i32 - own.height) / 2,
            ));
        }
        #[cfg(windows)]
        {
            use winit::platform::windows::{CornerPreference, WindowAttributesExtWindows};
            look = look
                .with_undecorated_shadow(true)
                .with_corner_preference(CornerPreference::Round);
        }
        #[cfg(target_os = "linux")]
        {
            use winit::platform::wayland::WindowAttributesExtWayland;
            // On X11 this sets the same class.
            look = look.with_name("brixell-setup", "brixell-setup");
        }
        let window = Rc::new(events.create_window(look)?);
        self.view.dark = os::dark()
            .or(window.theme().map(|t| t == Theme::Dark))
            .unwrap_or(true);
        let context = softbuffer::Context::new(window.clone())?;
        self.surface = Some(softbuffer::Surface::new(&context, window.clone())?);
        #[cfg(windows)]
        {
            self.speaker = Some(speak::Speaker::new(events, &window, self.news.clone()));
        }
        self.window = Some(window.clone());
        self.last = Instant::now();
        self.draw()?;
        window.set_visible(true);
        window.focus_window();
        window.request_redraw();
        Ok(())
    }

    fn draw(&mut self) -> Result<(), Box<dyn std::error::Error>> {
        let (Some(window), Some(surface)) = (&self.window, &mut self.surface) else {
            return Ok(());
        };
        let size = window.inner_size();
        let (Some(w), Some(h)) = (NonZeroU32::new(size.width), NonZeroU32::new(size.height)) else {
            return Ok(());
        };
        if self
            .canvas
            .as_ref()
            .is_none_or(|c| (c.pixels.width(), c.pixels.height()) != (size.width, size.height))
        {
            surface.resize(w, h)?;
            // From the size it really got, whatever the system thinks the scale is.
            self.canvas = Canvas::new(
                size.width,
                size.height,
                (size.width as f32 / WIDTH).min(size.height as f32 / HEIGHT),
            );
        }
        let Some(canvas) = &mut self.canvas else {
            return Ok(());
        };
        let now = Instant::now();
        self.view.tick((now - self.last).as_secs_f32());
        self.last = now;
        self.view.draw(canvas);
        let mut buffer = surface.buffer_mut()?;
        for (to, from) in buffer
            .iter_mut()
            .zip(canvas.pixels.data().as_chunks::<4>().0)
        {
            *to = u32::from(from[0]) << 16 | u32::from(from[1]) << 8 | u32::from(from[2]);
        }
        window.pre_present_notify();
        buffer.present()?;
        #[cfg(windows)]
        if let Some(speaker) = &mut self.speaker {
            speaker.update(&self.view, canvas.scale);
        }
        self.next = now + Duration::from_secs_f32(self.view.rest());
        Ok(())
    }

    /// Starts the job, or waits for the app to close first.
    fn begin(&mut self) {
        let dir = self.view.choices.dir.clone();
        if os::app_running(&dir) {
            self.view.go(Screen::Running);
            return;
        }
        self.view.go(Screen::Busy);
        self.finished = false;
        let (news, payload) = (self.news.clone(), self.payload.clone());
        let (mode, choices, wipe) = (self.view.mode, self.view.choices.clone(), self.view.wipe);
        std::thread::spawn(move || {
            let report = |step, done| {
                let _ = news.send_event(News::Progress(step, done));
            };
            let result = match (mode, payload) {
                (Mode::Install, Some(payload)) => os::install(&payload, &choices, &report),
                (Mode::Install, None) => Err(std::io::ErrorKind::UnexpectedEof.into()),
                (Mode::Remove, _) => os::uninstall(&dir, wipe, &report),
            };
            let _ = news.send_event(News::Finished(result.map_err(|e| e.to_string())));
        });
    }

    fn launch(&mut self) {
        if !std::mem::replace(&mut self.launched, true)
            && let Err(err) = os::launch(&self.view.choices.dir)
        {
            self.view.go(Screen::Failed(err.to_string()));
        }
    }

    fn act(&mut self, act: Act, events: &ActiveEventLoop) {
        match act {
            Act::Start => self.begin(),
            Act::Cancel => self.view.go(Screen::Welcome),
            Act::PickFolder => {
                let (news, now) = (self.news.clone(), self.view.choices.dir.clone());
                // Its own thread, so Brix keeps moving behind the dialog.
                std::thread::spawn(move || {
                    let _ = news.send_event(News::Folder(os::pick_folder(&now)));
                });
            }
            Act::Launch => {
                self.launch();
                if self.view.screen == Screen::Done {
                    events.exit();
                }
            }
            Act::Feedback => {
                os::open_url(ISSUES);
                events.exit();
            }
            Act::Download => {
                os::open_url(SITE);
                events.exit();
            }
            Act::Minimize => {
                if let Some(window) = &self.window {
                    window.set_minimized(true);
                }
            }
            Act::Close => {
                if self.view.screen != Screen::Busy {
                    events.exit();
                }
            }
        }
    }

    /// What happens by itself as time goes by.
    fn follow(&mut self, events: &ActiveEventLoop) {
        if self.view.screen == Screen::Running
            && self.asked_running.elapsed() > Duration::from_millis(500)
        {
            self.asked_running = Instant::now();
            if !os::app_running(&self.view.choices.dir) {
                self.begin();
            }
        }
        if self.view.screen == Screen::Busy && self.finished && self.view.caught_up() {
            self.view.go(Screen::Done);
            if self.view.mode == Mode::Install && self.view.open_after {
                self.launch();
            }
        }
        // Brix celebrates while the app opens, then gets out of the way.
        if self.launched && self.view.screen == Screen::Done && self.view.waited() > 2.2 {
            events.exit();
        }
    }
}

impl ApplicationHandler<News> for App {
    fn resumed(&mut self, events: &ActiveEventLoop) {
        if self.window.is_none()
            && let Err(err) = self.open(events)
        {
            eprintln!("Brixell setup: no window: {err}");
            events.exit();
        }
    }

    fn user_event(&mut self, _events: &ActiveEventLoop, news: News) {
        match news {
            News::Progress(step, done) => self.view.progress(step, done),
            News::Finished(Ok(())) => {
                self.finished = true;
                let step = if self.view.mode == Mode::Install {
                    Step::Finish
                } else {
                    Step::Remove
                };
                self.view.progress(step, 1.0);
            }
            News::Finished(Err(why)) => self.view.go(Screen::Failed(why)),
            News::Folder(Some(dir)) => self.view.choices.dir = dir,
            News::Folder(None) => {}
            #[cfg(windows)]
            News::Speak(event) => {
                if let Some(id) = speak::clicked(&event)
                    && let Some(act) = self.view.click(id)
                {
                    self.act(act, _events);
                }
            }
        }
    }

    fn window_event(&mut self, events: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        #[cfg(windows)]
        if let (Some(speaker), Some(window)) = (&mut self.speaker, &self.window) {
            speaker.window_event(window, &event);
        }
        let mut act = None;
        match event {
            WindowEvent::RedrawRequested => {
                if let Err(err) = self.draw() {
                    eprintln!("Brixell setup: {err}");
                    events.exit();
                }
                self.follow(events);
                return;
            }
            WindowEvent::CloseRequested => act = Some(Act::Close),
            WindowEvent::ThemeChanged(theme) => self.view.dark = theme == Theme::Dark,
            WindowEvent::ModifiersChanged(m) => self.shift = m.state().shift_key(),
            WindowEvent::CursorMoved { position, .. } => {
                let scale = self.canvas.as_ref().map_or(1.0, |c| c.scale);
                self.pointer = (position.x as f32 / scale, position.y as f32 / scale);
                let over = self.view.hover(Some(self.pointer));
                if let Some(window) = &self.window {
                    window.set_cursor(if over {
                        CursorIcon::Pointer
                    } else {
                        CursorIcon::Default
                    });
                }
            }
            WindowEvent::CursorLeft { .. } => {
                self.view.hover(None);
            }
            WindowEvent::MouseInput {
                state,
                button: MouseButton::Left,
                ..
            } => match state {
                ElementState::Pressed => {
                    if !self.view.press(self.pointer)
                        && let Some(window) = &self.window
                    {
                        let _ = window.drag_window();
                    }
                }
                ElementState::Released => act = self.view.release(self.pointer),
            },
            WindowEvent::KeyboardInput { event, .. } if event.state == ElementState::Pressed => {
                match event.logical_key {
                    Key::Named(NamedKey::Tab) => self.view.tab(self.shift),
                    Key::Named(NamedKey::Enter) if !event.repeat => act = self.view.key(true),
                    Key::Named(NamedKey::Space) if !event.repeat => act = self.view.key(false),
                    Key::Named(NamedKey::Escape) => act = Some(Act::Close),
                    _ => {}
                }
            }
            _ => {}
        }
        if let Some(act) = act {
            self.act(act, events);
        }
    }

    fn about_to_wait(&mut self, events: &ActiveEventLoop) {
        if Instant::now() >= self.next {
            if let Some(window) = &self.window {
                window.request_redraw();
                // A minimized window gets no redraw, but the job behind it still ends.
                if window.is_minimized() == Some(true) {
                    self.view.tick(self.last.elapsed().as_secs_f32());
                    self.last = Instant::now();
                    self.follow(events);
                }
            }
            self.next = Instant::now() + Duration::from_secs_f32(self.view.rest());
        }
        events.set_control_flow(ControlFlow::WaitUntil(self.next));
    }
}
