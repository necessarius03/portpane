//! What kind of program holds a port. Works from names, so it needs no privilege.

/// Process name without folder and .exe, as shown to people.
pub fn plain_name(name: &str) -> &str {
    let name = name.rsplit(['\\', '/']).next().unwrap_or(name);
    match name.len().checked_sub(4).and_then(|at| name.split_at_checked(at)) {
        Some((stem, end)) if end.eq_ignore_ascii_case(".exe") => stem,
        _ => name,
    }
}

pub fn database_name(process: &str) -> Option<&'static str> {
    Some(match plain_name(process).to_lowercase().as_str() {
        "postgres" | "postgresql" => "PostgreSQL",
        "mysql" | "mysqld" | "mysql-nt" | "mysqld-nt" => "MySQL",
        "mariadb" | "mariadbd" => "MariaDB",
        "sqlservr" => "SQL Server",
        "redis-server" | "memurai" | "valkey-server" => "Redis",
        "mongod" | "mongos" => "MongoDB",
        _ => return None,
    })
}

pub fn container_host(process: &str) -> Option<&'static str> {
    // macOS may cut long process names short, hence the prefixes.
    const DOCKER: [&str; 7] =
        ["com.docke", "docker-proxy", "dockerd", "docker desktop", "vpnkit", "orbstack", "rootlessport"];
    let name = plain_name(process).to_lowercase();
    if DOCKER.iter().any(|start| name.starts_with(start)) {
        return Some("docker");
    }
    matches!(name.as_str(), "wslrelay" | "wslhost").then_some("wsl")
}

const WINDOWS_SYSTEM: [&str; 20] = [
    "", "system", "idle", "registry", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "lsaiso", "svchost",
    "spoolsv", "fontdrvhost", "dwm", "explorer", "sihost", "taskhostw", "runtimebroker", "searchindexer",
];
const UNIX_SYSTEM: [&str; 15] = [
    "launchd", "systemd", "init", "systemd-resolve", "systemd-resolved", "sshd", "cupsd", "rapportd", "controlcenter",
    "mdnsresponder", "sharingd", "avahi-daemon", "networkmanager", "dnsmasq", "rpcbind",
];

/// Part of the operating system: shown on request, never stopped.
pub fn is_system(pid: u32, process: &str, program: Option<&str>, windows: bool) -> bool {
    let name = plain_name(process).to_lowercase();
    let program = program.unwrap_or("");
    if windows {
        let program = program.to_lowercase();
        let below_drive = program.get(1..).unwrap_or("");
        return pid <= 4
            || WINDOWS_SYSTEM.contains(&name.as_str())
            || name == "memcompression"
            || ["system32", "syswow64", "systemapps", "servicing"]
                .iter()
                .any(|folder| below_drive.starts_with(&format!(":\\windows\\{folder}\\")));
    }
    // PID 0 means the owner is hidden from us, not that it is the kernel.
    pid == 1
        || UNIX_SYSTEM.contains(&name.as_str())
        || ["/System/", "/usr/libexec/", "/usr/lib/systemd/", "/lib/systemd/"].iter().any(|at| program.starts_with(at))
}
