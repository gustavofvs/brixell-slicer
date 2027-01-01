//! Desktop entry point. `main.rs` stays thin; all app wiring lives here.

mod account_commands;
mod bambu_commands;
mod bed_commands;
mod catalog_commands;
mod clipboard;
mod cloud_commands;
mod commands;
mod community_commands;
mod erp_commands;
#[cfg(test)]
mod flow_tests;
mod open_files;
mod open_links;
mod photo_reader;
mod plugin_commands;
mod plugin_hooks;
mod secrets;
mod workspace;

use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{Emitter, Manager};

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

/// Whether the open project has changes that aren't saved. While it does, a
/// quit from the menu, Cmd+Q or the Dock waits for the window to ask first.
#[derive(Default)]
struct UnsavedChanges(AtomicBool);

#[tauri::command]
fn set_unsaved_changes(unsaved: bool, flag: tauri::State<'_, UnsavedChanges>) {
    flag.0.store(unsaved, Ordering::Relaxed);
}

/// Holds a quit while there is unsaved work, and has the window ask about it.
fn hold_quit(app: &tauri::AppHandle) -> bool {
    let unsaved = app.state::<UnsavedChanges>().0.load(Ordering::Relaxed);
    if unsaved {
        let _ = app.emit("brixell://quit-requested", ());
    }
    unsaved
}

/// Slicing uses every core but one: with none left the window cannot draw, and
/// it stood still until the slice was done.
fn leave_a_core_free() {
    let cores = std::thread::available_parallelism().map_or(1, usize::from);
    let _ = rayon::ThreadPoolBuilder::new()
        .num_threads(cores.saturating_sub(1).max(1))
        .build_global();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if brixell_mesh::step_worker() {
        return;
    }
    leave_a_core_free();
    tauri::Builder::default()
        // First, so a second launch ends before it loads anything.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            open_files::second_launch(app, args, &cwd);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_uri_scheme_protocol(plugin_commands::SCHEME, plugin_commands::sandbox)
        .setup(|app| {
            let state = commands::AppState::load(app.handle());
            let catalog_state = catalog_commands::CatalogState::load(app.handle());
            app.manage(state);
            app.manage(catalog_state);
            app.manage(bed_commands::BedState::load(app.handle()));
            app.manage(cloud_commands::CloudState::default());
            app.manage(bambu_commands::BambuState::load(app.handle()));
            app.manage(account_commands::AccountState::default());
            app.manage(plugin_commands::PluginState::load(app.handle()));
            erp_commands::start(app.handle());
            app.manage(UnsavedChanges::default());
            app.manage(open_files::OpenFiles::from_launch());
            open_links::clean();
            app.manage(open_links::OpenLinks::from_launch());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            set_unsaved_changes,
            open_files::take_open_files,
            open_links::take_open_links,
            open_links::download_link,
            commands::get_printer_setup,
            commands::get_profile,
            commands::save_user_profile,
            commands::delete_user_profile,
            commands::open_models,
            commands::get_mesh,
            commands::get_mesh_lod,
            commands::remove_model,
            commands::add_primitive,
            commands::duplicate_model,
            commands::repair_model,
            commands::simplify_model,
            commands::adaptive_layers,
            commands::thinnest_wall,
            commands::support_need,
            commands::import_profiles,
            commands::reload_model,
            commands::replace_model,
            commands::cut_model,
            commands::boolean_models,
            commands::add_text,
            commands::preview_piece,
            commands::make_pieces,
            commands::compare_profiles,
            commands::add_calibration,
            commands::font_families,
            commands::split_model,
            commands::list_printers,
            commands::save_gcode,
            commands::open_in_bambu_connect,
            commands::open_translation_help,
            commands::find_slicers,
            commands::slice,
            commands::cancel_slice,
            commands::slice_progress,
            commands::get_toolpaths,
            commands::keep_printing_gcode,
            commands::printing_toolpaths,
            commands::printing_parts,
            commands::get_gcode_lines,
            commands::slice_pictures,
            commands::release_preview_cache,
            commands::save_project,
            commands::open_project,
            commands::export_plate,
            cloud_commands::cloud_status,
            cloud_commands::cloud_login,
            cloud_commands::cloud_logout,
            cloud_commands::cloud_printers,
            cloud_commands::cloud_printer_detail,
            cloud_commands::cloud_send_print,
            cloud_commands::cloud_job,
            cloud_commands::cloud_control,
            cloud_commands::cloud_set_temperature,
            cloud_commands::cloud_set_fan,
            cloud_commands::cloud_set_speed_mode,
            cloud_commands::cloud_move_axis,
            cloud_commands::cloud_disengage_motors,
            cloud_commands::cloud_set_drying,
            cloud_commands::cloud_set_ace_slot,
            cloud_commands::cloud_set_ace_auto_feed,
            cloud_commands::cloud_set_light,
            cloud_commands::cloud_refresh_ace,
            cloud_commands::cloud_ace_feed_filament,
            cloud_commands::cloud_set_ai_settings,
            cloud_commands::cloud_rename_printer,
            cloud_commands::cloud_update_printer_firmware,
            cloud_commands::cloud_update_ace_firmware,
            cloud_commands::cloud_open_camera,
            bambu_commands::bambu_models,
            bambu_commands::bambu_discover,
            bambu_commands::bambu_add,
            bambu_commands::bambu_remove,
            bambu_commands::bambu_printers,
            bambu_commands::bambu_printer_detail,
            bambu_commands::bambu_job,
            bambu_commands::bambu_control,
            bambu_commands::bambu_skip_parts,
            bambu_commands::bambu_set_temperature,
            bambu_commands::bambu_set_fan,
            bambu_commands::bambu_set_speed_mode,
            bambu_commands::bambu_move_axis,
            bambu_commands::bambu_disengage_motors,
            bambu_commands::bambu_set_light,
            bambu_commands::bambu_feed_filament,
            bambu_commands::bambu_set_slot,
            bambu_commands::bambu_set_drying,
            bambu_commands::bambu_refresh,
            bambu_commands::bambu_set_ai_settings,
            bambu_commands::bambu_rename,
            bambu_commands::bambu_clear_error,
            bambu_commands::bambu_camera,
            bambu_commands::bambu_camera_stop,
            bambu_commands::bambu_send_print,
            bed_commands::bed_calibration,
            bed_commands::bed_forget_calibration,
            bed_commands::bed_outlines,
            bed_commands::bed_start,
            bed_commands::bed_add_pictures,
            bed_commands::bed_finish,
            bed_commands::bed_save_calibration,
            catalog_commands::catalog_token_status,
            catalog_commands::catalog_test_token,
            catalog_commands::catalog_search,
            catalog_commands::catalog_popular,
            catalog_commands::catalog_detail,
            catalog_commands::catalog_thumbnail,
            catalog_commands::catalog_download_file,
            catalog_commands::catalog_cancel_download,
            catalog_commands::catalog_cache_stats,
            catalog_commands::catalog_clear_cache,
            catalog_commands::catalog_library_get,
            catalog_commands::catalog_toggle_favorite,
            catalog_commands::catalog_toggle_queue,
            catalog_commands::catalog_pin_file,
            catalog_commands::catalog_create_collection,
            catalog_commands::catalog_delete_collection,
            catalog_commands::catalog_set_collection_item,
            catalog_commands::catalog_add_journal_entry,
            catalog_commands::catalog_delete_journal_entry,
            catalog_commands::catalog_save_variant,
            catalog_commands::catalog_delete_variant,
            catalog_commands::catalog_search_local,
            catalog_commands::inspect_catalog_file,
            catalog_commands::get_preview_mesh,
            catalog_commands::estimate_catalog_file,
            catalog_commands::get_recent_thumbnail,
            account_commands::account_status,
            account_commands::account_sign_in,
            account_commands::account_cancel_sign_in,
            account_commands::account_sign_out,
            account_commands::account_set_username,
            account_commands::account_delete,
            community_commands::community_gallery,
            community_commands::community_changes,
            community_commands::community_examples,
            community_commands::community_origin,
            community_commands::community_creator,
            community_commands::community_count_print,
            community_commands::community_use_plugin,
            community_commands::community_plugin_people,
            community_commands::community_forget_uses,
            community_commands::community_publish,
            community_commands::community_unpublish,
            community_commands::community_like,
            community_commands::community_report,
            community_commands::community_moderate,
            community_commands::community_install,
            community_commands::community_read_file,
            community_commands::community_save_file,
            erp_commands::erp_status,
            erp_commands::erp_companies,
            erp_commands::erp_connect,
            erp_commands::erp_disconnect,
            erp_commands::erp_set_printers,
            erp_commands::erp_jobs,
            erp_commands::erp_report,
            erp_commands::erp_advance,
            erp_commands::erp_starting,
            erp_commands::erp_not_started,
            erp_commands::erp_seen,
            erp_commands::erp_download,
            erp_commands::erp_order_quote,
            plugin_commands::plugins_list,
            plugin_commands::plugins_catalog,
            plugin_commands::plugin_starter,
            plugin_commands::plugin_copy,
            plugin_commands::plugin_inspect,
            plugin_commands::plugin_install,
            plugin_commands::plugin_remove,
            plugin_commands::plugin_set_enabled,
            plugin_commands::plugin_accept,
            plugin_commands::plugin_stop,
            plugin_commands::plugin_set_mode,
            plugin_commands::plugin_set_settings,
            plugin_commands::plugin_secrets,
            plugin_commands::plugin_set_secret,
            plugin_commands::plugin_forget_certificates,
            plugin_commands::plugin_code,
            plugin_commands::plugin_file,
            plugin_commands::plugin_storage,
            plugin_commands::plugin_set_storage,
            plugin_commands::plugin_take,
            plugin_commands::plugin_answer,
            plugin_commands::plugin_add_mesh,
            plugin_commands::plugin_gcode,
            plugin_commands::plugin_read_file,
            plugin_commands::plugin_write_file,
            plugin_commands::plugin_http,
            plugin_commands::plugin_mqtt_open,
            plugin_commands::plugin_mqtt_publish,
            plugin_commands::plugin_hang_up,
            plugin_commands::plugin_upload,
            plugin_commands::plugin_prepare_job,
            clipboard::copy_picture,
            clipboard::copy_text,
            photo_reader::photo_reader,
            photo_reader::read_print_photo,
            photo_reader::stop_reading_photo,
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|err| panic!("failed to start the app: {err}"))
        .run(|app, event| match event {
            // macOS does not send ExitRequested for Cmd+Q, the Dock or logging out.
            tauri::RunEvent::Ready => {
                let handle = app.clone();
                brixell_mac_quit::ask_before_quit(move || !hold_quit(&handle));
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Opened { urls } => {
                let files = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
                open_files::add(app, files);
                open_links::add(app, open_links::links(urls.into_iter().map(String::from)));
            }
            // A quit the user started (no exit code); the app's own exit(0) goes through.
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } if hold_quit(app) => api.prevent_exit(),
            _ => {}
        });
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
