import { execFile } from "node:child_process";
import { existsSync, readdirSync, readlinkSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { windowsCwd } from "./windows-cwd.js";

const run = promisify(execFile);
const exec = async (file: string, args: string[]): Promise<string> =>
  (await run(file, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 })).stdout;

export type Listener = { port: number; pid: number };
export type Project = { name: string; folder: string } | null;

export async function listListeners(): Promise<Listener[]> {
  const found = new Map<string, Listener>();
  const add = (port: number, pid: number) => {
    if (port > 0 && pid > 0) found.set(`${port}/${pid}`, { port, pid });
  };
  if (process.platform === "win32") {
    // The state column is translated on some systems, so a listener is
    // recognised by its remote port 0 instead of the word LISTENING.
    const parse = (text: string) => {
      for (const line of text.split(/\r?\n/)) {
        const cols = line.trim().split(/\s+/);
        if (cols[0] !== "TCP" || !cols[2]?.endsWith(":0")) continue;
        add(Number(cols[1]?.split(":").pop()), Number(cols.at(-1)));
      }
    };
    const outputs = await Promise.all([
      exec("netstat", ["-ano", "-p", "TCP"]),
      exec("netstat", ["-ano", "-p", "TCPv6"]),
    ]);
    outputs.forEach(parse);
  } else if (process.platform === "darwin") {
    let pid = 0;
    for (const line of (await exec("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"])).split("\n")) {
      if (line.startsWith("p")) pid = Number(line.slice(1));
      if (line.startsWith("n")) add(Number(line.split(":").pop()), pid);
    }
  } else {
    for (const line of (await exec("ss", ["-ltnpH"])).split("\n")) {
      const port = Number(line.trim().split(/\s+/)[3]?.split(":").pop());
      for (const match of line.matchAll(/pid=(\d+)/g)) add(port, Number(match[1]));
    }
  }
  return [...found.values()].sort((a, b) => a.port - b.port);
}

export async function processCwd(pid: number): Promise<string | null> {
  try {
    if (process.platform === "win32") return windowsCwd(pid);
    if (process.platform === "linux") return readlinkSync(`/proc/${pid}/cwd`);
    const out = await exec("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
    return out.split("\n").find((line) => line.startsWith("n"))?.slice(1) ?? null;
  } catch {
    return null;
  }
}

const MARKERS = new Set(["package.json", "Cargo.toml", "go.mod", "pyproject.toml", ".git"]);

export function projectOf(folder: string | null): Project {
  if (!folder) return null;
  for (let dir = path.resolve(folder); ; dir = path.dirname(dir)) {
    if (existsSync(dir)) {
      const hit = readdirSync(dir).some((name) => MARKERS.has(name) || /\.(csproj|sln)$/.test(name));
      if (hit) return { name: path.basename(dir), folder: dir };
    }
    if (dir === path.dirname(dir)) return null;
  }
}
