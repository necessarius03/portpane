#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! PortPane: which local ports are running, whose they are, and stopping them.
mod classify;
mod core;
mod probe;
mod process;
mod project;
mod scan;
mod settings;
mod stop;
#[cfg(test)]
mod tests;
#[cfg(windows)]
mod windows;

use crate::core::{AppState, Core};
use settings::{Place, Settings, Store, Theme};
use std::sync::Arc;
use stop::Outcome;
use tauri::{AppHandle, Manager, State, WebviewWindow, WindowEvent};
use tauri_plugin_opener::OpenerExt;

type Shared<'a> = State<'a, Arc<Core>>;

#[tauri::command]
fn get_state(core: Shared) -> AppState {
    core.state()
}

/// The window starts hidden and shows once it has something to show.
#[tauri::command]
fn show_window(window: WebviewWindow) {
    let _ = window.show();
}

#[tauri::command(async)]
fn stop_port(core: Shared, port: u16, pid: u32, started_at: Option<u64>) -> Outcome {
    core.stop(port, pid, started_at)
}

#[tauri::command(async)]
fn open_port(app: AppHandle, core: Shared, port: u16, pid: u32) -> bool {
    // The address comes from our own scan, never from the window.
    let url = core.find(port, pid).and_then(|entry| entry.url());
    url.is_some_and(|url| app.opener().open_url(url, None::<&str>).is_ok())
}

#[tauri::command(async)]
fn update_settings(window: WebviewWindow, core: Shared, settings: Settings) {
    let _ = window.set_theme(native_theme(settings.theme));
    core.update_settings(settings);
}

/// False when the user declined, or on systems where PortPane never does this.
#[tauri::command(async)]
fn relaunch_as_admin(window: WebviewWindow, core: Shared) -> bool {
    #[cfg(windows)]
    if !windows::is_admin() && windows::start_as_admin() {
        remember_place(&window, &core);
        window.app_handle().exit(0);
        return true;
    }
    let _ = (window, core);
    false
}

fn native_theme(theme: Theme) -> Option<tauri::Theme> {
    match theme {
        Theme::Light => Some(tauri::Theme::Light),
        Theme::Dark => Some(tauri::Theme::Dark),
        Theme::System => None,
    }
}

fn remember_place(window: &WebviewWindow, core: &Core) {
    if window.is_minimized().unwrap_or(true) {
        return;
    }
    if let (Ok(at), Ok(size)) = (window.outer_position(), window.inner_size()) {
        core.remember(Place { x: at.x, y: at.y, width: size.width, height: size.height });
    }
}

/// Puts the window back where it was, unless that screen is gone.
fn restore_place(window: &WebviewWindow, place: Place) {
    let title_bar_reachable = window.available_monitors().unwrap_or_default().iter().any(|monitor| {
        let (at, size) = (monitor.position(), monitor.size());
        place.x + 80 < at.x + size.width as i32
            && place.x + place.width as i32 > at.x + 80
            && place.y >= at.y - 10
            && place.y + 80 < at.y + size.height as i32
    });
    if title_bar_reachable {
        let _ = window.set_position(tauri::PhysicalPosition::new(place.x, place.y));
        let _ = window.set_size(tauri::PhysicalSize::new(place.width, place.height));
    }
}

fn main() {
    #[cfg(windows)]
    windows::wait_for_previous();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .setup(|app| {
            // Tests use a folder of their own.
            let folder = match std::env::var_os("PORTPANE_DATA_DIR") {
                Some(folder) => folder.into(),
                None => app.path().app_config_dir()?,
            };
            let core = Arc::new(Core::new(Store::open(folder), app.handle().clone()));
            app.manage(core.clone());
            let window = app.get_webview_window("main").expect("the window is in tauri.conf.json");
            let saved = core.saved();
            let _ = window.set_theme(native_theme(saved.settings.theme));
            if let Some(place) = saved.window {
                restore_place(&window, place);
            }
            let (closing, closing_core) = (window.clone(), core.clone());
            window.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { .. } = event {
                    remember_place(&closing, &closing_core);
                }
            });
            core.start();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_state,
            show_window,
            stop_port,
            open_port,
            update_settings,
            relaunch_as_admin
        ])
        .run(tauri::generate_context!())
        .expect("PortPane could not start");
}
