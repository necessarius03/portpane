//! The running processes: how they relate, when they started, and ending them.
use std::collections::HashMap;
use std::path::PathBuf;
use sysinfo::{Pid, Process, ProcessRefreshKind, ProcessStatus, ProcessesToUpdate, System, UpdateKind};

pub type Parents = HashMap<u32, u32>;

pub struct Processes(System);

impl Processes {
    pub fn new() -> Self {
        Self(System::new().expect("this system is supported"))
    }

    /// Names and parents of every process.
    pub fn refresh(&mut self) {
        self.0.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().without_tasks());
    }

    /// Folder, program and command line, which cost more, for a few processes.
    pub fn read_details(&mut self, pids: impl IntoIterator<Item = u32>) {
        let pids: Vec<Pid> = pids.into_iter().map(Pid::from_u32).collect();
        let details = ProcessRefreshKind::nothing()
            .without_tasks()
            .with_cwd(UpdateKind::OnlyIfNotSet)
            .with_exe(UpdateKind::OnlyIfNotSet)
            .with_cmd(UpdateKind::OnlyIfNotSet);
        self.0.refresh_processes_specifics(ProcessesToUpdate::Some(&pids), false, details);
    }

    fn get(&self, pid: u32) -> Option<&Process> {
        // On Linux an ended process stays listed until its parent collects it.
        self.0.process(Pid::from_u32(pid)).filter(|p| !matches!(p.status(), ProcessStatus::Zombie | ProcessStatus::Dead))
    }

    pub fn name(&self, pid: u32) -> Option<String> {
        self.get(pid).map(|process| process.name().to_string_lossy().into_owned())
    }

    pub fn cwd(&self, pid: u32) -> Option<PathBuf> {
        self.get(pid)?.cwd().filter(|folder| !folder.as_os_str().is_empty()).map(|folder| folder.components().collect())
    }

    pub fn program(&self, pid: u32) -> Option<String> {
        self.get(pid)?.exe().map(|file| file.to_string_lossy().into_owned())
    }

    pub fn command(&self, pid: u32) -> String {
        let quoted = |part: &std::ffi::OsString| {
            let part = part.to_string_lossy();
            if part.is_empty() || part.contains(' ') { format!("\"{part}\"") } else { part.into_owned() }
        };
        self.get(pid).map(|process| process.cmd().iter().map(quoted).collect::<Vec<_>>().join(" ")).unwrap_or_default()
    }

    /// Milliseconds since 1970. Together with the PID it names one exact process.
    pub fn started_at(&self, pid: u32) -> Option<u64> {
        #[cfg(windows)]
        return self.get(pid).and_then(|_| crate::windows::started_at(pid));
        #[cfg(not(windows))]
        return self.get(pid).map(|process| process.start_time() * 1000).filter(|time| *time > 0);
    }

    pub fn parents(&self) -> Parents {
        self.0.processes().iter().map(|(pid, process)| (pid.as_u32(), process.parent().map_or(0, Pid::as_u32))).collect()
    }

    /// All processes started by this one, directly or not.
    pub fn children(&self, parents: &Parents, pid: u32) -> Vec<u32> {
        // A real child is never older than its parent.
        descendants(parents, pid, |child, parent| match (self.started_at(child), self.started_at(parent)) {
            (Some(child), Some(parent)) => child >= parent,
            _ => false,
        })
    }

    #[cfg(unix)]
    pub fn signal(&self, pid: u32, signal: sysinfo::Signal) {
        if let Some(process) = self.get(pid) {
            process.kill_with(signal);
        }
    }
}

/// Windows reuses PIDs and never updates a child whose parent has ended, so a
/// stranger can look like a child. `is_child` weeds those out.
pub fn descendants(parents: &Parents, pid: u32, is_child: impl Fn(u32, u32) -> bool) -> Vec<u32> {
    let mut found = vec![pid];
    let mut next = 0;
    while next < found.len() {
        let parent = found[next];
        let children: Vec<u32> = parents
            .iter()
            .filter(|(id, above)| **above == parent && !found.contains(id) && is_child(**id, parent))
            .map(|(id, _)| *id)
            .collect();
        found.extend(children);
        next += 1;
    }
    found.split_off(1)
}

/// Parent, grandparent and so on, nearest first.
pub fn ancestors(parents: &Parents, pid: u32) -> Vec<u32> {
    let mut found = Vec::new();
    let mut at = parents.get(&pid).copied();
    while let Some(id) = at.filter(|id| *id != 0 && *id != pid && parents.contains_key(id) && !found.contains(id)) {
        found.push(id);
        at = parents.get(&id).copied();
    }
    found
}

/// Whether we have the right to end a process. Does not end it.
pub fn may_stop(pid: u32) -> bool {
    #[cfg(windows)]
    return crate::windows::may_stop(pid);
    #[cfg(unix)]
    // Signal 0 only checks; nothing is sent.
    return unsafe { libc::kill(pid as i32, 0) } == 0
        || std::io::Error::last_os_error().raw_os_error() != Some(libc::EPERM);
}
