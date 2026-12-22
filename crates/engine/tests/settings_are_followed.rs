//! Every print setting the app shows must do something in this engine: one
//! that is ignored lies to the user, one that is refused makes the slice fail.

use brixell_core::settings::SETTINGS;

const CONFIG: &str = include_str!("../src/config.rs");

/// Shown, but only Orca follows it for now.
const ONLY_ORCA: &[&str] = &["flush_into_infill"];

#[test]
fn every_setting_on_screen_is_followed() {
    let (before, rest) = CONFIG
        .split_once("const NOT_YET")
        .expect("the refused list");
    let (refused, after) = rest.split_once("\n];").expect("the end of the list");
    let quoted = |id: &str| format!("\"{id}\"");
    let missing: Vec<_> = SETTINGS
        .iter()
        .map(|d| d.id)
        .filter(|id| !ONLY_ORCA.contains(id))
        .filter(|id| {
            let q = quoted(id);
            refused.contains(&q) || !(before.contains(&q) || after.contains(&q))
        })
        .collect();
    assert!(missing.is_empty(), "ignored or refused: {missing:?}");
}
