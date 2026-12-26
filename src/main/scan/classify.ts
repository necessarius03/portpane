// What kind of program holds a port. Works from names, so it needs no privilege.
import type { PortEntry } from "../../shared/types.ts";

const DATABASES: [RegExp, string][] = [
  [/^postgres(ql)?$/, "PostgreSQL"],
  [/^mysqld?(-nt)?$/, "MySQL"],
  [/^mariadbd?$/, "MariaDB"],
  [/^sqlservr$/, "SQL Server"],
  [/^(redis-server|memurai|valkey-server)$/, "Redis"],
  [/^mongo[ds]$/, "MongoDB"],
];

/** Process name without folder and .exe, as shown to people. */
export const plainName = (name: string): string => name.replace(/^.*[\\/]/, "").replace(/\.exe$/i, "");

export function databaseName(processName: string): string | null {
  const name = plainName(processName).toLowerCase();
  return DATABASES.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}

export function containerHost(processName: string): PortEntry["host"] {
  const name = plainName(processName).toLowerCase();
  // macOS may cut long process names short, hence the prefixes.
  if (/^(com\.docke|docker-proxy|dockerd|docker desktop|vpnkit|orbstack|rootlessport)/.test(name)) return "docker";
  if (/^(wslrelay|wslhost)$/.test(name)) return "wsl";
  return null;
}

const WINDOWS_SYSTEM = new Set([
  "", "system", "idle", "registry", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "lsaiso", "svchost",
  "spoolsv", "fontdrvhost", "dwm", "explorer", "sihost", "taskhostw", "runtimebroker", "searchindexer", "memcompression",
]);
const UNIX_SYSTEM = new Set([
  "launchd", "systemd", "init", "systemd-resolve", "systemd-resolved", "sshd", "cupsd", "rapportd", "controlcenter",
  "mdnsresponder", "sharingd", "avahi-daemon", "networkmanager", "dnsmasq", "rpcbind",
]);

/** Part of the operating system: shown on request, never stopped. */
export function isSystemProcess(
  pid: number, processName: string, program: string | null, platform: NodeJS.Platform = process.platform,
): boolean {
  const name = plainName(processName).toLowerCase();
  if (platform === "win32") {
    return pid <= 4 || WINDOWS_SYSTEM.has(name) || /^[a-z]:\\windows\\(system32|syswow64|systemapps|servicing)\\/i.test(program ?? "");
  }
  // PID 0 means the owner is hidden from us, not that it is the kernel.
  return pid === 1 || UNIX_SYSTEM.has(name) || /^\/(System|usr\/libexec|usr\/lib\/systemd|lib\/systemd)\//.test(program ?? "");
}
