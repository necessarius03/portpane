//! Stops the process behind a port, after checking it is still the same one.
use serde::Serialize;
use std::time::{Duration, Instant};

use crate::classify::plain_name;
use crate::process::{Parents, Processes, ancestors, may_stop};
use crate::scan::{Entry, Stop, listeners};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Stopped,
    /// The process ended or changed before we got to it.
    Gone,
    NeedsAdmin,
    NotAllowed,
    Failed,
}

/// A port that was taken again right after the user stopped it.
#[derive(Clone, PartialEq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Respawn {
    pub port: u16,
    pub pid: u32,
    pub by: String,
}

/// What is true at the moment of stopping, which may differ from the last scan.
pub struct Now {
    pub listening: bool,
    pub started_at: Option<u64>,
    pub own_pid: u32,
    pub children: Vec<u32>,
}

/// Reasons to refuse before touching anything. None means it may be stopped.
pub fn refusal(entry: &Entry, now: &Now) -> Option<Outcome> {
    match entry.stop {
        Stop::System | Stop::Docker | Stop::Wsl | Stop::Ended => return Some(Outcome::NotAllowed),
        _ if entry.pid == now.own_pid || now.children.contains(&now.own_pid) => return Some(Outcome::NotAllowed),
        _ if entry.pid <= 4 => return Some(Outcome::NeedsAdmin),
        _ => {}
    }
    // The system may have given the PID to another program since the last scan.
    if !now.listening {
        return Some(Outcome::Gone);
    }
    match (now.started_at, entry.started_at) {
        (Some(now), Some(then)) if now == then => None,
        // Without a start time we cannot tell, so we never guess.
        (None, None) => Some(Outcome::NeedsAdmin),
        _ => Some(Outcome::Gone),
    }
}

pub fn stop_port(entry: &Entry) -> Outcome {
    let mut processes = Processes::new();
    processes.refresh();
    let children = processes.children(&processes.parents(), entry.pid);
    let now = Now {
        listening: listeners().iter().any(|l| l.port == entry.port && l.pid == entry.pid),
        started_at: processes.started_at(entry.pid),
        own_pid: std::process::id(),
        children,
    };
    if let Some(refused) = refusal(entry, &now) {
        return refused;
    }
    if !may_stop(entry.pid) {
        return Outcome::NeedsAdmin;
    }
    let tree: Vec<(u32, u64)> = std::iter::once(entry.pid)
        .chain(now.children)
        .filter_map(|pid| Some((pid, processes.started_at(pid)?)))
        .collect();
    if stop_tree(&mut processes, &tree) { Outcome::Stopped } else { Outcome::Failed }
}

#[cfg(windows)]
fn stop_tree(_: &mut Processes, tree: &[(u32, u64)]) -> bool {
    crate::windows::stop(tree)
}

#[cfg(unix)]
fn stop_tree(processes: &mut Processes, tree: &[(u32, u64)]) -> bool {
    use sysinfo::Signal;
    // Ask politely first, so servers can clean up after themselves.
    for (signal, patience) in [(Signal::Term, 2000), (Signal::Kill, 1000)] {
        let left = |processes: &Processes| -> Vec<u32> {
            tree.iter().filter(|(pid, started)| processes.started_at(*pid) == Some(*started)).map(|(pid, _)| *pid).collect()
        };
        for pid in left(processes) {
            processes.signal(pid, signal);
        }
        let begin = Instant::now();
        while begin.elapsed() < Duration::from_millis(patience) {
            std::thread::sleep(Duration::from_millis(50));
            processes.refresh();
            if left(processes).is_empty() {
                return true;
            }
        }
    }
    processes.started_at(tree[0].0) != Some(tree[0].1)
}

/// Whether a program's job is to start others again. Most run inside node or
/// python, so only their command tells.
pub fn keeper_in(process: &str, command: &str) -> Option<&'static str> {
    const SHELLS: [&str; 9] = ["cmd", "powershell", "pwsh", "bash", "sh", "zsh", "fish", "dash", "nu"];
    let name = plain_name(process).to_lowercase();
    if name.starts_with("docker") || name.starts_with("com.docke") {
        return Some("Docker");
    }
    // A shell only mentions tools. The tool itself is a process of its own.
    let command = if SHELLS.contains(&name.trim_start_matches('-')) { "" } else { command };
    let text = format!("{name} {command}").to_lowercase();
    let mut words = text.split(|c: char| !c.is_alphanumeric() && c != '_');
    words.find_map(|word| match word {
        "pm2" => Some("PM2"),
        "nodemon" => Some("nodemon"),
        "forever" => Some("forever"),
        "supervisord" => Some("supervisord"),
        _ => None,
    })
}

/// Who started a process, and whether that is a known keeper.
fn starter_of(processes: &mut Processes, parents: &Parents, pid: u32) -> (String, bool) {
    let above = ancestors(parents, pid);
    processes.read_details(above.iter().copied());
    for id in &above {
        if let Some(keeper) = keeper_in(&processes.name(*id).unwrap_or_default(), &processes.command(*id)) {
            return (keeper.into(), true);
        }
    }
    let parent = above.first().and_then(|id| processes.name(*id)).unwrap_or_default();
    match plain_name(&parent).to_lowercase().as_str() {
        "services" => ("Windows Service".into(), true),
        "launchd" => ("launchd".into(), true),
        "systemd" => ("systemd".into(), true),
        _ => (plain_name(&parent).into(), false),
    }
}

/// Faster than anyone can type the command again, so a program did it.
const TOO_FAST_FOR_PEOPLE: Duration = Duration::from_millis(1500);

/// Watches a freed port for a moment and reports who took it back.
pub fn watch_respawn(entry: &Entry) -> Option<Respawn> {
    let begin = Instant::now();
    while begin.elapsed() < Duration::from_secs(4) {
        let next = listeners().into_iter().find(|l| l.port == entry.port && l.pid != entry.pid && l.pid > 0);
        if let Some(next) = next {
            let quick = begin.elapsed() < TOO_FAST_FOR_PEOPLE;
            let mut processes = Processes::new();
            processes.refresh();
            let parents = processes.parents();
            let (by, keeper) = starter_of(&mut processes, &parents, next.pid);
            // Later than that, it may well be the user starting the server again.
            return (keeper || quick).then_some(Respawn { port: entry.port, pid: next.pid, by });
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    None
}
