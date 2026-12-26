// Keeps the list of ports current. Ports show at once; slower facts follow.
import type { PortEntry } from "../../shared/types.ts";
import { containerHost, databaseName, isSystemProcess, plainName } from "./classify.ts";
import { isLoopback, listListeners, type Listener } from "./listeners.ts";
import { probeWeb } from "./probe.ts";
import { ancestors, descendants, listProcesses, processDetails, type ProcessDetails, type Processes } from "./processes.ts";
import { findProject } from "./project.ts";

const INTERVAL = 2000;
// A server may listen before it can answer, for example while it compiles.
const PROBE_TIMEOUTS = [1500, 4000, 8000, 15000];

type Probe = { result: PortEntry["web"]; tries: number; busy: boolean };
type Owner = { port: number; pid: number; addresses: string[] };

/** One row per port and program: IPv4 and IPv6 merge, and so do worker processes. */
export function groupListeners(listeners: Listener[], table: Processes): Owner[] {
  const owners = new Map<string, Owner>();
  for (const { port, pid, address } of listeners) {
    const key = `${port}/${pid}`;
    const owner = owners.get(key) ?? { port, pid, addresses: [] };
    owner.addresses.push(address);
    owners.set(key, owner);
  }
  const all = [...owners.values()];
  return all
    .filter((owner) => {
      const above = ancestors(table, owner.pid);
      const main = all.find((other) => other.port === owner.port && other.pid !== owner.pid && above.includes(other.pid));
      main?.addresses.push(...owner.addresses);
      return !main;
    })
    .sort((a, b) => a.port - b.port || a.pid - b.pid);
}

const RANK: Record<PortEntry["kind"], number> = { dev: 2, database: 1, other: 3, system: 4 };
const rank = (entry: PortEntry) => (entry.isProject ? 0 : RANK[entry.kind]);

/** Your own projects first, then databases, then programs that happen to listen. */
export const byUsefulness = (a: PortEntry, b: PortEntry): number => rank(a) - rank(b) || a.port - b.port || a.pid - b.pid;

export class Scanner {
  ports: PortEntry[] = [];
  scanned = false;
  #details = new Map<number, ProcessDetails>();
  #probes = new Map<string, Probe>();
  #owners: Owner[] = [];
  #table: Processes = new Map();
  #timer: NodeJS.Timeout | undefined;
  #current: Promise<void> | null = null;
  #stopped = false;
  readonly #onChange: () => void;

  constructor(onChange: () => void) {
    this.#onChange = onChange;
  }

  start() {
    const loop = async () => {
      await this.scan().catch((error) => console.error("Port scan failed:", error));
      if (!this.#stopped) this.#timer = setTimeout(loop, INTERVAL);
    };
    void loop();
  }

  stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  /** Scans now. When a scan is already running, waits for it and scans again. */
  async scan(): Promise<void> {
    if (this.#current) await this.#current.catch(() => {});
    this.#current ??= this.#scan().finally(() => (this.#current = null));
    return this.#current;
  }

  find(port: number, pid?: number): PortEntry | undefined {
    const same = this.ports.filter((entry) => entry.port === port);
    return same.find((entry) => entry.pid === pid) ?? (pid === undefined ? (same.find((e) => e.web) ?? same[0]) : undefined);
  }

  async #scan() {
    const [listeners, table] = await Promise.all([listListeners(), listProcesses()]);
    this.#table = table;
    this.#owners = groupListeners(listeners, table);

    const pids = new Set(this.#owners.map((owner) => owner.pid));
    for (const pid of this.#details.keys()) if (!pids.has(pid)) this.#details.delete(pid);
    const keys = new Set(this.#owners.map(({ port, pid }) => `${port}/${pid}`));
    for (const key of this.#probes.keys()) if (!keys.has(key)) this.#probes.delete(key);

    const unknown = [...pids].filter((pid) => !this.#details.has(pid));
    if (unknown.length && process.platform !== "win32") this.#publish();
    await Promise.all(unknown.map(async (pid) => this.#details.set(pid, await processDetails(pid))));
    this.scanned = true;
    this.#publish();
    for (const entry of this.ports) this.#probe(entry);
  }

  #describe({ port, pid, addresses }: Owner): PortEntry {
    const rawName = this.#table.get(pid)?.name ?? "";
    const details = this.#details.get(pid);
    const processName = plainName(rawName);
    const database = databaseName(rawName);
    const host = containerHost(rawName);
    const system = !database && !host && isSystemProcess(pid, rawName, details?.program ?? null);
    const project = database || host || system ? null : findProject(details?.cwd ?? null);
    const web = this.#probes.get(`${port}/${pid}`)?.result ?? null;
    const reachable = addresses.some((a) => isLoopback(a) || ["0.0.0.0", "::", "*", ""].includes(a));
    return {
      port, pid, processName, web, host, isProject: !!project,
      name: database ?? { docker: "Docker", wsl: "WSL", none: undefined }[host ?? "none"] ?? project?.name ?? processName,
      folder: project?.folder ?? (system || host || database ? null : (details?.cwd ?? null)),
      startedAt: details?.startedAt ?? null,
      childCount: system || pid <= 0 ? 0 : descendants(this.#table, pid).length,
      lan: addresses.some((address) => !isLoopback(address)),
      kind: database ? "database" : system ? "system" : project || web ? "dev" : "other",
      urlHost: reachable ? "localhost" : (addresses[0]?.includes(":") ? `[${addresses[0]}]` : (addresses[0] ?? "localhost")),
    };
  }

  #publish() {
    this.ports = this.#owners.map((owner) => this.#describe(owner)).sort(byUsefulness);
    this.#onChange();
  }

  #probe(entry: PortEntry) {
    if (entry.kind === "database" || entry.kind === "system") return;
    const key = `${entry.port}/${entry.pid}`;
    const probe = this.#probes.get(key) ?? { result: null, tries: 0, busy: false };
    const timeout = PROBE_TIMEOUTS[probe.tries];
    if (probe.busy || probe.result || !timeout) return;
    this.#probes.set(key, probe);
    probe.busy = true;
    void probeWeb(entry.urlHost.replace(/^\[|\]$/g, ""), entry.port, timeout).then((result) => {
      Object.assign(probe, { result, tries: probe.tries + 1, busy: false });
      if (result && this.#probes.get(key) === probe) this.#publish();
    });
  }
}
