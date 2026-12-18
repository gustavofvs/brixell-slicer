//! Desktop entry point. `main.rs` stays thin; all app wiring lives here.

mod commands;
mod workspace;

use serde::Serialize;
use tauri::Manager;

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
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let state = commands::AppState::load(app.handle());
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            commands::get_printer_setup,
            commands::get_profile,
            commands::save_user_profile,
            commands::delete_user_profile,
            commands::open_models,
            commands::get_mesh,
            commands::remove_model,
            commands::add_primitive,
            commands::duplicate_model,
            commands::cut_model,
            commands::split_model,
            commands::list_printers,
            commands::save_gcode,
            commands::find_slicers,
            commands::slice,
            commands::cancel_slice,
            commands::get_toolpaths,
            commands::get_gcode_lines,
            commands::save_project,
            commands::open_project,
            commands::export_plate,
        ])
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

    /// `tauri.conf.json` has to repeat the name (the OS reads it at bundle time),
    /// so this keeps it in step with `brixell_core::product`.
    #[test]
    fn tauri_config_matches_product_identity() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("valid tauri.conf.json");
        assert_eq!(conf["productName"], brixell_core::product::NAME);
        assert_eq!(conf["identifier"], brixell_core::product::IDENTIFIER);
        assert_eq!(
            conf["app"]["windows"][0]["title"],
            brixell_core::product::NAME
        );
    }
}
