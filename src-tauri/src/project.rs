//! From a working folder to the project it belongs to.
use std::path::{Path, PathBuf};

fn is_marker(name: &str) -> bool {
    let lower = name.to_lowercase();
    ["package.json", "Cargo.toml", "go.mod", "pyproject.toml", ".git"].contains(&name)
        || [".csproj", ".sln", ".slnx"].iter().any(|end| lower.ends_with(end))
}

/// Installed programs often ship a package.json too, but they are not projects.
fn is_installed(folder: &Path) -> bool {
    let text = format!("{}{}", folder.display(), std::path::MAIN_SEPARATOR);
    if cfg!(windows) {
        let text = text.to_lowercase();
        let app_data = ["\\appdata\\local\\", "\\appdata\\roaming\\"]
            .iter()
            .any(|at| text.match_indices(at).any(|(i, _)| !text[i + at.len()..].starts_with("temp\\")));
        return app_data
            || ["\\program files\\", "\\program files (x86)\\", "\\windows\\", "\\programdata\\"]
                .iter()
                .any(|at| text.contains(at));
    }
    ["/Applications/", "/Library/", "/System/", "/usr/", "/opt/", "/snap/", "/nix/"].iter().any(|at| text.starts_with(at))
        || ["/Library/Application Support/", "/Library/Caches/"].iter().any(|at| text.contains(at))
}

pub fn find_project(folder: &Path, home: Option<&Path>) -> Option<(String, PathBuf)> {
    if is_installed(folder) {
        return None;
    }
    // A marker in the home folder or a drive root would claim everything below it.
    for dir in folder.ancestors() {
        if dir.parent().is_none() || Some(dir) == home {
            return None;
        }
        let Ok(files) = std::fs::read_dir(dir) else { continue }; // Unreadable or deleted.
        if files.flatten().any(|file| is_marker(&file.file_name().to_string_lossy())) {
            return Some((dir.file_name()?.to_string_lossy().into_owned(), dir.components().collect()));
        }
    }
    None
}
