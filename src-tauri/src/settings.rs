//! Settings and the window's place, in one JSON file on this machine.
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    Light,
    Dark,
    #[default]
    System,
}

#[derive(Clone, PartialEq, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: Theme,
    pub show_system: bool,
}

/// In physical pixels, as the system counts them.
#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
pub struct Place {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, PartialEq, Debug, Default)]
pub struct Saved {
    pub settings: Settings,
    pub window: Option<Place>,
}

/// Keeps every readable part and falls back to defaults for the rest.
pub fn parse(text: &str) -> Saved {
    let Ok(data) = serde_json::from_str::<serde_json::Value>(text) else { return Saved::default() };
    let part = |value: &serde_json::Value| value.clone();
    let settings = &data["settings"];
    Saved {
        settings: Settings {
            theme: serde_json::from_value(part(&settings["theme"])).unwrap_or_default(),
            show_system: settings["showSystem"].as_bool().unwrap_or_default(),
        },
        window: serde_json::from_value(part(&data["window"])).ok(),
    }
}

pub struct Store {
    file: PathBuf,
    pub saved: Saved,
}

impl Store {
    pub fn open(folder: PathBuf) -> Self {
        let file = folder.join("settings.json");
        let saved = parse(&std::fs::read_to_string(&file).unwrap_or_default());
        Self { file, saved }
    }

    /// Writes to a second file first, so a crash never leaves half a file.
    pub fn save(&self) {
        let text = serde_json::json!({ "settings": self.saved.settings, "window": self.saved.window }).to_string();
        let new = self.file.with_extension("new");
        let written = std::fs::create_dir_all(self.file.parent().unwrap_or(&self.file))
            .and_then(|()| std::fs::write(&new, text))
            .and_then(|()| std::fs::rename(&new, &self.file));
        if let Err(error) = written {
            eprintln!("Could not save settings: {error}");
        }
    }
}
