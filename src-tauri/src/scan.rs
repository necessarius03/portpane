//! One scan: which program listens on which TCP port, and what it belongs to.
use netstat2::{AddressFamilyFlags, ProtocolFlags, ProtocolSocketInfo, TcpState, get_sockets_info};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, UdpSocket};
use std::path::PathBuf;

use crate::classify::{container_host, database_name, is_system, plain_name};
use crate::process::{Parents, Processes, ancestors, may_stop};
use crate::project::find_project;

pub struct Listener {
    pub port: u16,
    pub pid: u32,
    pub address: IpAddr,
}

/// One row per port and program: IPv4 and IPv6 merge, and so do worker processes.
pub struct Owner {
    pub port: u16,
    pub pid: u32,
    pub addresses: Vec<IpAddr>,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Project,
    Database,
    Other,
    System,
}

/// What the stop button can do for a port.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stop {
    Yes,
    NeedsAdmin,
    /// The real server runs inside a container or WSL.
    Docker,
    Wsl,
    /// Part of the operating system.
    System,
    /// The program that opened the port has ended, but the port is still held.
    Ended,
}

#[derive(Clone, PartialEq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub port: u16,
    /// 0 when the system does not tell us who owns the port.
    pub pid: u32,
    /// Project, service or program name. Empty when unknown.
    pub name: String,
    pub process: String,
    pub kind: Kind,
    pub stop: Stop,
    pub web: Option<&'static str>,
    pub folder: Option<PathBuf>,
    pub command: String,
    /// Milliseconds since 1970.
    pub started_at: Option<u64>,
    /// Processes that stop together with this one.
    pub children: usize,
    /// True when other machines on the network may connect.
    pub open_to_lan: bool,
    /// The address for those machines, when known.
    pub lan_address: Option<String>,
    #[serde(skip)]
    pub url_host: String,
    #[serde(skip)]
    pub probe_at: SocketAddr,
}

/// `listeners`, another library, also looks up names, and leaves out every
/// port whose program name it cannot read. This one only gives ports and PIDs.
pub fn listeners() -> Vec<Listener> {
    let every_ip = AddressFamilyFlags::IPV4 | AddressFamilyFlags::IPV6;
    let mut found = Vec::new();
    for socket in get_sockets_info(every_ip, ProtocolFlags::TCP).unwrap_or_default() {
        let ProtocolSocketInfo::Tcp(tcp) = socket.protocol_socket_info else { continue };
        if tcp.state != TcpState::Listen {
            continue;
        }
        let pids = if socket.associated_pids.is_empty() { vec![0] } else { socket.associated_pids };
        found.extend(pids.into_iter().map(|pid| Listener { port: tcp.local_port, pid, address: tcp.local_addr }));
    }
    found
}

pub fn group(listeners: Vec<Listener>, parents: &Parents) -> Vec<Owner> {
    let mut rows: BTreeMap<(u16, u32), Vec<IpAddr>> = BTreeMap::new();
    for l in listeners {
        rows.entry((l.port, l.pid)).or_default().push(l.address);
    }
    let keys: HashSet<(u16, u32)> = rows.keys().copied().collect();
    let mut owners: BTreeMap<(u16, u32), Vec<IpAddr>> = BTreeMap::new();
    for ((port, pid), addresses) in rows {
        // The topmost process that holds the same port speaks for its workers.
        let main = ancestors(parents, pid).into_iter().rfind(|id| keys.contains(&(port, *id)));
        owners.entry((port, main.unwrap_or(pid))).or_default().extend(addresses);
    }
    owners.into_iter().map(|((port, pid), addresses)| Owner { port, pid, addresses }).collect()
}

pub fn is_loopback(address: &IpAddr) -> bool {
    address.to_canonical().is_loopback()
}

/// An address that surely has a listener. "localhost" may first try one that has
/// none, and Windows takes two seconds to say so.
fn probe_address(addresses: &[IpAddr], port: u16) -> SocketAddr {
    let best = addresses.iter().min_by_key(|a| (!a.is_unspecified() && !is_loopback(a), a.is_ipv6()));
    let address = match best {
        Some(IpAddr::V6(a)) if a.is_unspecified() => Ipv6Addr::LOCALHOST.into(),
        Some(a) if !a.is_unspecified() => *a,
        _ => Ipv4Addr::LOCALHOST.into(),
    };
    SocketAddr::new(address, port)
}

/// This machine's address on the network. Picks a route only; sends nothing.
fn lan_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    socket.local_addr().ok().map(|address| address.ip()).filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
}

pub struct Scanner {
    processes: Processes,
    home: Option<PathBuf>,
    /// Ports whose program had already ended at the last scan.
    ended: HashSet<(u16, u32)>,
}

impl Scanner {
    pub fn new() -> Self {
        Self { processes: Processes::new(), home: std::env::home_dir(), ended: HashSet::new() }
    }

    pub fn scan(&mut self) -> Vec<Entry> {
        let found = listeners();
        self.processes.refresh();
        self.processes.read_details(found.iter().map(|l| l.pid).collect::<HashSet<_>>());
        let parents = self.processes.parents();
        let lan = lan_ip();
        let mut ended = HashSet::new();
        let mut entries: Vec<Entry> = group(found, &parents)
            .iter()
            .map(|owner| self.describe(owner, &parents, lan))
            // While a program closes, its port may outlive it for a moment.
            .filter(|e| e.stop != Stop::Ended || (ended.insert((e.port, e.pid)) && self.ended.contains(&(e.port, e.pid))))
            .collect();
        self.ended = ended;
        entries.sort_by_key(|e| (e.kind, e.port, e.pid));
        entries
    }

    fn describe(&self, owner: &Owner, parents: &Parents, lan: Option<IpAddr>) -> Entry {
        let (port, pid) = (owner.port, owner.pid);
        let raw = self.processes.name(pid);
        let ended = raw.is_none() && pid > 4;
        let raw = raw.unwrap_or_default();
        let database = database_name(&raw);
        let host = container_host(&raw);
        let known = database.is_some() || host.is_some();
        let system = !known && !ended && is_system(pid, &raw, self.processes.program(pid).as_deref(), cfg!(windows));
        let cwd = self.processes.cwd(pid).filter(|_| !known && !system);
        let project = cwd.as_ref().and_then(|cwd| find_project(cwd, self.home.as_deref()));
        let outside = owner.addresses.iter().find(|a| !is_loopback(a));
        // A port on every address answers at the machine's own.
        let lan_ip = outside.and_then(|a| if a.is_unspecified() { lan } else { Some(*a) });
        let probe_at = probe_address(&owner.addresses, port);
        Entry {
            port,
            pid,
            name: match (database, host, &project) {
                (Some(name), ..) => name.into(),
                (_, Some("docker"), _) => "Docker".into(),
                (_, Some(_), _) => "WSL".into(),
                (.., Some((name, _))) => name.clone(),
                _ => plain_name(&raw).into(),
            },
            process: plain_name(&raw).into(),
            kind: match () {
                _ if database.is_some() => Kind::Database,
                _ if system => Kind::System,
                _ if project.is_some() => Kind::Project,
                _ => Kind::Other,
            },
            stop: match host {
                _ if system => Stop::System,
                _ if ended => Stop::Ended,
                Some("docker") => Stop::Docker,
                Some(_) => Stop::Wsl,
                None if pid == 0 || !may_stop(pid) => Stop::NeedsAdmin,
                None => Stop::Yes,
            },
            web: None,
            folder: project.map(|(_, folder)| folder).or(cwd),
            command: if known || system { String::new() } else { self.processes.command(pid) },
            started_at: self.processes.started_at(pid),
            children: if system || pid == 0 {
                0
            } else {
                let children = self.processes.children(parents, pid);
                // Windows gives console programs a helper that ends by itself.
                children.iter().filter(|id| self.processes.name(**id).is_none_or(|name| name != "conhost.exe")).count()
            },
            open_to_lan: outside.is_some(),
            lan_address: lan_ip.map(|ip| SocketAddr::new(ip, port).to_string()),
            url_host: if probe_at.ip().is_loopback() { "localhost".into() } else { bracketed(probe_at.ip()) },
            probe_at,
        }
    }
}

fn bracketed(ip: IpAddr) -> String {
    if ip.is_ipv6() { format!("[{ip}]") } else { ip.to_string() }
}

impl Entry {
    /// The page behind this port. Always http or https on this machine.
    pub fn url(&self) -> Option<String> {
        self.web.map(|protocol| format!("{protocol}://{}:{}/", self.url_host, self.port))
    }
}
