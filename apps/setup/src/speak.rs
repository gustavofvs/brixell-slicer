//! Tells screen readers what is in the window, since it draws everything itself.

use crate::News;
use crate::view::{Id, View};
use accesskit::{Action, Live, Node, NodeId, Rect, Role, Toggled, TreeId, TreeInfo, TreeUpdate};
use accesskit_winit::{Adapter, Event, WindowEvent as Asked};
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, EventLoopProxy};
use winit::window::Window;

const ROOT: NodeId = NodeId(0);
const TEXT: NodeId = NodeId(1);
const IDS: [Id; 9] = [
    Id::Primary,
    Id::Secondary,
    Id::Shortcut,
    Id::Files,
    Id::Open,
    Id::Folder,
    Id::Wipe,
    Id::Minimize,
    Id::Close,
];

fn node_id(id: Id) -> NodeId {
    NodeId(IDS.iter().position(|i| *i == id).unwrap_or_default() as u64 + 10)
}

pub struct Speaker {
    adapter: Adapter,
    /// What was last told, to stay quiet while nothing changes.
    told: String,
}

impl Speaker {
    pub fn new(events: &ActiveEventLoop, window: &Window, news: EventLoopProxy<News>) -> Self {
        Self {
            adapter: Adapter::with_event_loop_proxy(events, window, news),
            told: String::new(),
        }
    }

    pub fn window_event(&mut self, window: &Window, event: &WindowEvent) {
        self.adapter.process_event(window, event);
    }

    pub fn update(&mut self, view: &View, scale: f32) {
        let now = format!("{}{:?}{:?}", view.spoken(), view.items, view.focus);
        let mut told = false;
        if now != self.told {
            self.adapter.update_if_active(|| {
                told = true;
                tree(view, scale)
            });
        }
        if told {
            self.told = now;
        }
    }
}

fn tree(view: &View, scale: f32) -> TreeUpdate {
    let mut text = Node::new(Role::Label);
    text.set_value(view.spoken());
    text.set_live(Live::Polite);
    let mut nodes = vec![(TEXT, text)];
    for item in &view.items {
        let mut node = Node::new(if item.on.is_some() {
            Role::Switch
        } else {
            Role::Button
        });
        node.set_label(item.label.clone());
        let a = item.area;
        node.set_bounds(Rect::new(
            f64::from(a.x * scale),
            f64::from(a.y * scale),
            f64::from((a.x + a.w) * scale),
            f64::from((a.y + a.h) * scale),
        ));
        node.add_action(Action::Click);
        if let Some(on) = item.on {
            node.set_toggled(Toggled::from(on));
        }
        nodes.push((node_id(item.id), node));
    }
    let mut root = Node::new(Role::Window);
    root.set_children(nodes.iter().map(|(id, _)| *id).collect::<Vec<_>>());
    nodes.push((ROOT, root));
    TreeUpdate {
        nodes,
        tree: Some(TreeInfo::new(ROOT)),
        tree_id: TreeId::ROOT,
        focus: view.focus.map_or(ROOT, node_id),
    }
}

/// The control a screen reader clicked. A new reader gets the tree on the next picture.
pub fn clicked(event: &Event) -> Option<Id> {
    match &event.window_event {
        Asked::ActionRequested(request) if request.action == Action::Click => IDS
            .into_iter()
            .find(|id| node_id(*id) == request.target_node),
        _ => None,
    }
}
