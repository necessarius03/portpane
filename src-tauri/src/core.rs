//! Keeps the list of ports current and tells the window when it changes.
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::probe::probe_web;
use crate::scan::{Entry, Kind, Scanner, Stop};
use crate::settings::{Place, Saved, Settings, Store};
use crate::stop::{Outcome, Respawn, stop_port, watch_respawn};

const INTERVAL: Duration = Duration::from_secs(2);
/// A server may listen before it can answer, for example while it compiles.
const PROBE_TIMEOUTS: [u64; 4] = [1500, 4000, 8000, 15000];
const RESPAWN_SHOWN: Duration = Duration::from_secs(20);

#[derive(Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppState {
    platform: &'static str,
    elevated: bool,
    /// False until the first scan has finished.
    scanned: bool,
    ports: Vec<Entry>,
    settings: Settings,
    respawn: Option<Respawn>,
}

#[derive(Default)]
struct Probe {
    result: Option<&'static str>,
    tries: usize,
    busy: bool,
}

pub struct Core {
    app: AppHandle,
    elevated: bool,
    scanned: AtomicBool,
    scanner: Mutex<Scanner>,
    ports: Mutex<Vec<Entry>>,
    probes: Mutex<HashMap<(u16, u32), Probe>>,
    store: Mutex<Store>,
    respawn: Mutex<Option<Respawn>>,
    sent: Mutex<Option<AppState>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

impl Core {
    pub fn new(store: Store, app: AppHandle) -> Self {
        Self {
            app,
            #[cfg(windows)]
            elevated: crate::windows::is_admin(),
            #[cfg(unix)]
            elevated: unsafe { libc::geteuid() } == 0,
            scanned: AtomicBool::new(false),
            scanner: Mutex::new(Scanner::new()),
            ports: Mutex::default(),
            probes: Mutex::default(),
            store: Mutex::new(store),
            respawn: Mutex::default(),
            sent: Mutex::default(),
        }
    }

    pub fn start(self: &Arc<Self>) {
        let core = self.clone();
        std::thread::spawn(move || {
            loop {
                core.scan();
                std::thread::sleep(INTERVAL);
            }
        });
    }

    pub fn state(&self) -> AppState {
        AppState {
            platform: std::env::consts::OS,
            elevated: self.elevated,
            scanned: self.scanned.load(Ordering::Relaxed),
            ports: self.entries(),
            settings: lock(&self.store).saved.settings.clone(),
            respawn: lock(&self.respawn).clone(),
        }
    }

    /// The ports of the last scan, with what is known about their pages.
    fn entries(&self) -> Vec<Entry> {
        let ports = lock(&self.ports).clone();
        let probes = lock(&self.probes);
        ports.into_iter().map(|e| Entry { web: probes.get(&(e.port, e.pid)).and_then(|p| p.result), ..e }).collect()
    }

    pub fn find(&self, port: u16, pid: u32) -> Option<Entry> {
        self.entries().into_iter().find(|entry| entry.port == port && entry.pid == pid)
    }

    fn publish(&self) {
        // Held while sending, so that states arrive in order.
        let mut sent = lock(&self.sent);
        let state = self.state();
        if sent.as_ref() != Some(&state) {
            let _ = self.app.emit("state", &state);
            *sent = Some(state);
        }
    }

    fn scan(self: &Arc<Self>) {
        let mut scanner = lock(&self.scanner);
        let entries = scanner.scan();
        *lock(&self.ports) = entries.clone();
        drop(scanner);
        self.scanned.store(true, Ordering::Relaxed);
        lock(&self.probes).retain(|(port, pid), _| entries.iter().any(|e| e.port == *port && e.pid == *pid));
        self.publish();
        for entry in &entries {
            self.probe(entry);
        }
    }

    /// Asks a new port, in the background, whether it is a web server.
    fn probe(self: &Arc<Self>, entry: &Entry) {
        if matches!(entry.kind, Kind::Database | Kind::System) || entry.stop == Stop::Ended {
            return;
        }
        let (key, address) = ((entry.port, entry.pid), entry.probe_at);
        let mut probes = lock(&self.probes);
        let probe = probes.entry(key).or_default();
        let Some(timeout) = PROBE_TIMEOUTS.get(probe.tries).filter(|_| !probe.busy && probe.result.is_none()) else { return };
        probe.busy = true;
        let core = self.clone();
        std::thread::spawn(move || {
            let result = probe_web(address, Duration::from_millis(*timeout));
            if let Some(probe) = lock(&core.probes).get_mut(&key) {
                *probe = Probe { result, tries: probe.tries + 1, busy: false };
            }
            if result.is_some() {
                core.publish();
            }
        });
    }

    pub fn stop(self: &Arc<Self>, port: u16, pid: u32, started_at: Option<u64>) -> Outcome {
        // The window may show an older list than ours.
        let Some(entry) = self.find(port, pid).filter(|entry| entry.started_at == started_at) else { return Outcome::Gone };
        let outcome = stop_port(&entry);
        if outcome == Outcome::Stopped {
            *lock(&self.respawn) = None;
            self.watch(entry);
        }
        self.scan();
        outcome
    }

    /// A program that restarts the server shows up a little later.
    fn watch(self: &Arc<Self>, entry: Entry) {
        let core = self.clone();
        std::thread::spawn(move || {
            let Some(respawn) = watch_respawn(&entry) else { return };
            *lock(&core.respawn) = Some(respawn.clone());
            core.scan();
            std::thread::sleep(RESPAWN_SHOWN);
            let mut shown = lock(&core.respawn);
            if shown.as_ref() == Some(&respawn) {
                *shown = None;
            }
            drop(shown);
            core.publish();
        });
    }

    pub fn saved(&self) -> Saved {
        lock(&self.store).saved.clone()
    }

    pub fn update_settings(&self, settings: Settings) {
        let mut store = lock(&self.store);
        store.saved.settings = settings;
        store.save();
        drop(store);
        self.publish();
    }

    pub fn remember(&self, place: Place) {
        let mut store = lock(&self.store);
        store.saved.window = Some(place);
        store.save();
    }
}
