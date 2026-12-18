//! Desktop entry point. `main.rs` stays thin; all app wiring lives here.

use serde::Serialize;

/// Basic facts about the running build, shown in the About area.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    name: &'static str,
    version: &'static str,
    os: &'static str,
    arch: &'static str,
}

fn app_info() -> AppInfo {
    AppInfo {
        name: brixell_core::product::NAME,
        version: brixell_core::product::VERSION,
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    app_info()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![get_app_info])
        .run(tauri::generate_context!())
        .unwrap_or_else(|err| panic!("failed to start the app: {err}"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_reports_current_platform() {
        let info = app_info();
        assert_eq!(info.name, brixell_core::product::NAME);
        assert_eq!(info.os, std::env::consts::OS);
        assert!(!info.version.is_empty());
    }
}
