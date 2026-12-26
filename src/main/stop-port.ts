// Stops the process behind a port, after checking it is still the same one.
import type { PortEntry, Respawn, StopResult } from "../shared/types.ts";
import { exec } from "./scan/exec.ts";
import { listListeners } from "./scan/listeners.ts";
import { ancestors, descendants, listProcesses, processDetails, startedAt, type Processes } from "./scan/processes.ts";
import { plainName } from "./scan/classify.ts";
import * as windows from "./scan/windows.ts";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Reasons to refuse before touching anything. Null means it may be stopped. */
export function refusal(
  entry: PortEntry,
  now: { listening: boolean; startedAt: number | null; table: Processes },
  self = process.pid,
): StopResult | null {
  if (entry.kind === "system" || entry.host || entry.pid === self) return "not-allowed";
  if (entry.pid <= 0) return "needs-admin";
  // The system may have given the PID to another program since the last scan.
  if (!now.listening || !now.table.has(entry.pid) || now.startedAt !== entry.startedAt) return "gone";
  if (descendants(now.table, entry.pid).includes(self)) return "not-allowed";
  return null;
}

function mayStop(pid: number): boolean {
  if (process.platform === "win32") return windows.canTerminate(pid);
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "EPERM";
  }
}

function signal(pids: number[], name: NodeJS.Signals): number[] {
  return pids.filter((pid) => {
    try {
      process.kill(pid, name);
      return true;
    } catch {
      return false; // Already gone.
    }
  });
}

async function stopTree(pid: number, table: Processes) {
  if (process.platform === "win32") {
    // Not "/T": it trusts parent PIDs, which may belong to strangers by now.
    const tree = [pid, ...descendants(table, pid)].flatMap((id) => ["/PID", String(id)]);
    await exec("taskkill", ["/F", ...tree], 10_000);
    return;
  }
  // Ask politely first, so servers can clean up after themselves.
  let left = signal([pid, ...descendants(table, pid)], "SIGTERM");
  for (let waited = 0; left.length && waited < 2000; waited += 100) {
    await sleep(100);
    const running = await listProcesses();
    left = left.filter((id) => running.has(id));
  }
  signal(left, "SIGKILL");
}

export async function stopPort(entry: PortEntry): Promise<StopResult> {
  const [listeners, table, started] = await Promise.all([listListeners(), listProcesses(), startedAt(entry.pid)]);
  const listening = listeners.some(({ port, pid }) => port === entry.port && pid === entry.pid);
  const refused = refusal(entry, { listening, startedAt: started, table });
  if (refused) return refused;
  if (!mayStop(entry.pid)) return "needs-admin";
  await stopTree(entry.pid, table);
  for (let waited = 0; waited < 3000; waited += 100) {
    if ((await startedAt(entry.pid).catch(() => null)) !== entry.startedAt || !(await listProcesses()).has(entry.pid)) return "stopped";
    await sleep(100);
  }
  return "failed";
}

const KEEPERS: [RegExp, string][] = [
  [/\bpm2\b/i, "PM2"],
  [/\bnodemon\b/i, "nodemon"],
  [/\bforever\b/i, "forever"],
  [/\bsupervisord\b/i, "supervisord"],
  [/\bdocker/i, "Docker"],
];

const SERVICE_MANAGERS: Record<string, string> = { services: "Windows Service", launchd: "launchd", systemd: "systemd" };

/** Who started a process: a known keeper anywhere above it, or else its parent. */
export async function starterOf(table: Processes, pid: number): Promise<{ by: string; keeper: boolean }> {
  const above = ancestors(table, pid);
  for (const id of above) {
    const text = `${table.get(id)?.name} ${(await processDetails(id)).commandLine ?? ""}`;
    const known = KEEPERS.find(([pattern]) => pattern.test(text));
    if (known) return { by: known[1], keeper: true };
  }
  const parent = plainName(table.get(above[0] ?? 0)?.name ?? "");
  const manager = SERVICE_MANAGERS[parent.toLowerCase()];
  return manager ? { by: manager, keeper: true } : { by: parent, keeper: false };
}

// Faster than anyone can type the command again, so a program did it.
const TOO_FAST_FOR_PEOPLE = 1500;

/** Watches a freed port for a moment and reports who took it back. */
export async function watchRespawn(entry: PortEntry, ms = 4000): Promise<Respawn | null> {
  const begin = Date.now();
  for (; Date.now() - begin < ms; await sleep(250)) {
    const next = (await listListeners()).find(({ port, pid }) => port === entry.port && pid !== entry.pid && pid > 0);
    if (!next) continue;
    const quick = Date.now() - begin < TOO_FAST_FOR_PEOPLE;
    const starter = await starterOf(await listProcesses(), next.pid);
    // Later than that, it may well be the user starting the server again.
    return starter.keeper || quick ? { port: entry.port, pid: next.pid, name: entry.name, ...starter } : null;
  }
  return null;
}
