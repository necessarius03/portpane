/// The window may call these and nothing else. See capabilities/main.json.
const COMMANDS: &[&str] = &["get_state", "show_window", "stop_port", "open_port", "update_settings", "relaunch_as_admin"];

fn main() {
    let commands = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("the app configuration is valid");
}
