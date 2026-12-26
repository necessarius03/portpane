// The running processes, how they relate, and what we can learn about one.
import { readFileSync, readlinkSync } from "node:fs";
import path from "node:path";
import { exec } from "./exec.ts";
import * as windows from "./windows.ts";

export type Processes = Map<number, { parent: number; name: string }>;
export type ProcessDetails = {
  startedAt: number | null;
  cwd: string | null;
  /** Full path of the program file, when readable. */
  program: string | null;
  commandLine: string | null;
};

export function parsePs(text: string): Processes {
  const table: Processes = new Map();
  for (const line of text.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (match) table.set(Number(match[1]), { parent: Number(match[2]), name: path.posix.basename(match[3]!) });
  }
  return table;
}

export async function listProcesses(): Promise<Processes> {
  if (process.platform === "win32") return windows.processTable();
  return parsePs(await exec("ps", ["-axo", "pid=,ppid=,comm="]));
}

export async function processDetails(pid: number): Promise<ProcessDetails> {
  if (pid <= 0) return { startedAt: null, cwd: null, program: null, commandLine: null };
  if (process.platform === "win32") {
    return { startedAt: windows.startTime(pid), program: windows.imagePath(pid), ...windows.launchInfo(pid) };
  }
  const ps = (field: string) => exec("ps", ["-p", String(pid), "-o", `${field}=`]).then((out) => out.trim() || null);
  const [started, program, commandLine, cwd] = await Promise.all([
    ps("lstart"), programPath(pid, ps), ps("args"), workingFolder(pid),
  ]);
  const time = started ? Date.parse(started) : NaN;
  return { startedAt: Number.isNaN(time) ? null : time, program, commandLine, cwd };
}

async function programPath(pid: number, ps: (field: string) => Promise<string | null>): Promise<string | null> {
  if (process.platform === "darwin") return ps("comm");
  try {
    return readlinkSync(`/proc/${pid}/exe`);
  } catch {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0")[0] || null;
    } catch {
      return null;
    }
  }
}

async function workingFolder(pid: number): Promise<string | null> {
  try {
    if (process.platform === "linux") return readlinkSync(`/proc/${pid}/cwd`);
    const out = await exec("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
    return out.split("\n").find((line) => line.startsWith("n"))?.slice(1) ?? null;
  } catch {
    return null;
  }
}

/** The start time alone: together with the PID it names one exact process. */
export async function startedAt(pid: number): Promise<number | null> {
  if (process.platform === "win32") return windows.startTime(pid);
  const time = Date.parse((await exec("ps", ["-p", String(pid), "-o", "lstart="])).trim());
  return Number.isNaN(time) ? null : time;
}

/**
 * All processes started by this one, directly or not, nearest first.
 * Windows reuses PIDs and never updates a child whose parent has ended, so a
 * stranger can look like a child. A real child is never older than its parent.
 */
export function descendants(
  table: Processes, pid: number,
  isChild: (child: number, parent: number) => boolean = process.platform === "win32" ? bornLater : () => true,
): number[] {
  const children = new Map<number, number[]>();
  for (const [id, { parent }] of table) if (id !== parent) children.set(parent, [...(children.get(parent) ?? []), id]);
  const found: number[] = [];
  const seen = new Set([pid]);
  for (let level = [pid]; level.length; ) {
    level = level
      .flatMap((id) => (children.get(id) ?? []).filter((child) => isChild(child, id)))
      .filter((id) => !seen.has(id) && seen.add(id));
    found.push(...level);
  }
  return found;
}

function bornLater(child: number, parent: number): boolean {
  const [born, before] = [windows.startTime(child), windows.startTime(parent)];
  return born !== null && before !== null && born >= before;
}

/** Parent, grandparent and so on, nearest first. */
export function ancestors(table: Processes, pid: number): number[] {
  const found: number[] = [];
  for (let id = table.get(pid)?.parent; id && table.has(id) && !found.includes(id) && id !== pid; id = table.get(id)?.parent) {
    found.push(id);
  }
  return found;
}
