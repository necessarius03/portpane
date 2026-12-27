// What the list shows: which rows, in which group, in which order.
import type { Kind, Port, State } from "./backend.ts";

/** A row that is being stopped, or was stopped a moment ago, keeps its place. */
export type Ghost = { entry: Port; done: boolean };
export type Row = { entry: Port; ghost?: "stopping" | "stopped" };
export type Group = { kind: Kind; title: string; count: number; open: boolean; rows: Row[] };

export const keyOf = ({ port, pid }: Pick<Port, "port" | "pid">) => `${port}/${pid}`;

export const nameOf = (entry: Port): string => entry.name || "Unknown program";

const TITLES: [Kind, string][] = [["project", "Projects"], ["database", "Databases"], ["other", "Other"], ["system", "System"]];

export function rowsOf(ports: Port[], ghosts: Ghost[], showSystem: boolean): Row[] {
  const rows: Row[] = ports.filter((entry) => showSystem || entry.kind !== "system").map((entry) => ({ entry }));
  for (const { entry, done } of ghosts) {
    const at = rows.findIndex((row) => keyOf(row.entry) === keyOf(entry));
    const ghost = done ? "stopped" : "stopping";
    if (at >= 0) rows[at] = { entry, ghost };
    // Someone took the port back: the new row replaces the old one.
    else if (!ports.some(({ port }) => port === entry.port)) rows.push({ entry, ghost });
  }
  return rows.sort((a, b) => a.entry.port - b.entry.port || a.entry.pid - b.entry.pid);
}

export function groupsOf(rows: Row[], query: string, closed: ReadonlySet<Kind>): Group[] {
  const words = query.trim().toLowerCase();
  const found = rows.filter(({ entry }) => `${entry.port} ${nameOf(entry)} ${entry.process}`.toLowerCase().includes(words));
  return TITLES.map(([kind, title]) => {
    const own = found.filter(({ entry }) => entry.kind === kind);
    // A search must not hide what it found.
    const open = !!words || !closed.has(kind);
    return { kind, title, open, count: own.filter((row) => row.ghost !== "stopped").length, rows: own };
  }).filter((group) => group.rows.length);
}

/** What to say about the search, or null when the list says enough. */
export function answer(query: string, groups: Group[], { ports, scanned }: State): { title: string; body: string } | null {
  if (!scanned) return { title: "Looking for ports", body: "This only takes a moment." };
  const words = query.trim();
  if (!words) return groups.length ? null : { title: "No ports yet", body: "Start a project and its port shows up here." };
  const port = /^\d{1,5}$/.test(words) ? Number(words) : 0;
  if (port > 0 && port < 65536) {
    const owner = ports.find((entry) => entry.port === port);
    // With matches on screen, only answer once the number looks finished.
    if (!owner && (!groups.length || words.length >= 4)) {
      return { title: `Port ${port} is free`, body: "No process is using it." };
    }
    if (owner && !groups.length) return { title: `Port ${port} is in use`, body: `${nameOf(owner)}, part of the operating system.` };
  }
  return groups.length ? null : { title: "Nothing found", body: "Try another name." };
}

export function uptime(startedAt: number | null, now = Date.now()): string {
  if (startedAt === null) return "";
  const minutes = Math.floor((now - startedAt) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} hr`;
  const days = Math.floor(minutes / (24 * 60));
  return days === 1 ? "1 day" : `${days} days`;
}

/** Shortens the home folder to "~", as terminals do. */
export const shortFolder = (folder: string): string =>
  folder.replace(/^([A-Z]:\\Users\\[^\\]+|\/Users\/[^/]+|\/home\/[^/]+)(?=[\\/]|$)/i, "~");

/** Why a port cannot be stopped here, in a few words. Null when it can. */
export function obstacle(entry: Port, elevated: boolean): string | null {
  switch (entry.stop) {
    case "needsAdmin": return elevated ? "The system does not allow it" : "Needs admin rights";
    case "docker": return "Stop its container in Docker";
    case "wsl": return "Stop its server in WSL";
    default: return null;
  }
}

export const canAsk = (entry: Port): boolean => entry.stop !== "system" && entry.stop !== "ended";
