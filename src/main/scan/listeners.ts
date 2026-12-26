// Which process listens on which TCP port. One short command per system.
import { exec } from "./exec.ts";

export type Listener = { port: number; pid: number; address: string };

function splitAddress(text: string): { address: string; port: number } | null {
  const at = text.lastIndexOf(":");
  const port = Number(text.slice(at + 1));
  if (at < 0 || !Number.isInteger(port) || port <= 0) return null;
  return { address: text.slice(0, at).replace(/^\[|\]$/g, "").replace(/%.*$/, ""), port };
}

export function parseNetstat(text: string): Listener[] {
  const found: Listener[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/);
    // The state column is translated on some systems. A listener is the row
    // whose remote port is 0, in every language.
    if (cols[0] !== "TCP" || !cols[1] || !cols[2]?.endsWith(":0")) continue;
    const local = splitAddress(cols[1]);
    const pid = Number(cols.at(-1));
    if (local && Number.isInteger(pid)) found.push({ ...local, pid });
  }
  return found;
}

export function parseLsof(text: string): Listener[] {
  const found: Listener[] = [];
  let pid = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    if (!line.startsWith("n")) continue;
    const local = splitAddress(line.slice(1));
    if (local) found.push({ ...local, pid });
  }
  return found;
}

export function parseSs(text: string): Listener[] {
  const found: Listener[] = [];
  for (const line of text.split("\n")) {
    const local = splitAddress(line.trim().split(/\s+/)[3] ?? "");
    if (!local) continue;
    const pids = [...line.matchAll(/pid=(\d+)/g)].map((match) => Number(match[1]));
    // Without root, ss hides the owner of other users' ports.
    for (const pid of pids.length ? new Set(pids) : [0]) found.push({ ...local, pid });
  }
  return found;
}

export async function listListeners(): Promise<Listener[]> {
  if (process.platform === "win32") {
    const outputs = await Promise.all([
      exec("netstat", ["-ano", "-p", "TCP"]),
      exec("netstat", ["-ano", "-p", "TCPv6"]),
    ]);
    return outputs.flatMap(parseNetstat);
  }
  if (process.platform === "darwin") {
    return parseLsof(await exec("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]));
  }
  return parseSs(await exec("ss", ["-ltnpH"]));
}

export function isLoopback(address: string): boolean {
  return address === "::1" || address === "localhost" || /^(::ffff:)?127\./.test(address);
}
