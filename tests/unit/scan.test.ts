import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { containerHost, databaseName, isSystemProcess } from "../../src/main/scan/classify.ts";
import { isLoopback, parseLsof, parseNetstat, parseSs } from "../../src/main/scan/listeners.ts";
import { ancestors, descendants, parsePs } from "../../src/main/scan/processes.ts";
import { findProject } from "../../src/main/scan/project.ts";
import type { PortEntry } from "../../src/shared/types.ts";
import { byUsefulness, groupListeners } from "../../src/main/scan/scanner.ts";

test("netstat: listeners are found in any display language", () => {
  const text = `
  Proto  Lokale Adresse         Remoteadresse          Status           PID
  TCP    0.0.0.0:3000           0.0.0.0:0              ABHÖREN          1200
  TCP    [::1]:5173             [::]:0                 LISTENING        1300
  TCP    127.0.0.1:50000        127.0.0.1:3000         ESTABLISHED      1400
  UDP    0.0.0.0:5353           *:*                                     1500`;
  assert.deepEqual(parseNetstat(text), [
    { port: 3000, pid: 1200, address: "0.0.0.0" },
    { port: 5173, pid: 1300, address: "::1" },
  ]);
});

test("lsof: every address belongs to the process above it", () => {
  assert.deepEqual(parseLsof("p501\nf23\nn*:3000\nf24\nn[::1]:3001\np777\nf5\nn127.0.0.1:8080\n"), [
    { port: 3000, pid: 501, address: "*" },
    { port: 3001, pid: 501, address: "::1" },
    { port: 8080, pid: 777, address: "127.0.0.1" },
  ]);
});

test("ss: ports of other users are kept, without an owner", () => {
  const text = `LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=42,fd=18),("node",pid=43,fd=18))
LISTEN 0 4096 127.0.0.53%lo:53 0.0.0.0:*
LISTEN 0 128 [::]:22 [::]:*`;
  assert.deepEqual(parseSs(text), [
    { port: 3000, pid: 42, address: "127.0.0.1" },
    { port: 3000, pid: 43, address: "127.0.0.1" },
    { port: 53, pid: 0, address: "127.0.0.53" },
    { port: 22, pid: 0, address: "::" },
  ]);
});

test("only addresses of this machine count as local", () => {
  for (const address of ["127.0.0.1", "127.0.0.53", "::1", "::ffff:127.0.0.1"]) assert.ok(isLoopback(address), address);
  for (const address of ["0.0.0.0", "::", "*", "192.168.1.5"]) assert.ok(!isLoopback(address), address);
});

test("ps: names keep spaces and lose their folder", () => {
  const table = parsePs("  1     0 /sbin/launchd\n  90     1 /Applications/My App.app/Contents/MacOS/My App\n");
  assert.deepEqual(table.get(90), { parent: 1, name: "My App" });
});

const tree = new Map([
  [1, { parent: 0, name: "init" }],
  [10, { parent: 1, name: "npm" }],
  [11, { parent: 10, name: "node" }],
  [12, { parent: 11, name: "worker" }],
  [13, { parent: 11, name: "worker" }],
]);

test("the process tree is walked in both directions", () => {
  const always = () => true;
  assert.deepEqual(descendants(tree, 10, always), [11, 12, 13]);
  assert.deepEqual(ancestors(tree, 12), [11, 10, 1]);
  const loop = new Map([[5, { parent: 6, name: "a" }], [6, { parent: 5, name: "b" }]]);
  assert.deepEqual(descendants(loop, 5, always), [6]);
  assert.deepEqual(ancestors(loop, 5), [6]);
});

test("a stranger that only looks like a child is left out, with everything below it", () => {
  assert.deepEqual(descendants(tree, 10, (child) => child !== 11), []);
});

test("IPv4, IPv6 and worker processes share one row; unrelated programs do not", () => {
  const rows = groupListeners([
    { port: 3000, pid: 11, address: "0.0.0.0" },
    { port: 3000, pid: 11, address: "::" },
    { port: 3000, pid: 12, address: "0.0.0.0" },
    { port: 3000, pid: 99, address: "::1" },
    { port: 80, pid: 11, address: "::1" },
  ], tree);
  assert.deepEqual(rows.map(({ port, pid }) => [port, pid]), [[80, 11], [3000, 11], [3000, 99]]);
});

test("projects come first, system ports last", () => {
  const entry = (port: number, kind: PortEntry["kind"], isProject = false) => ({ port, pid: 1, kind, isProject }) as PortEntry;
  const sorted = [entry(135, "system"), entry(900, "other"), entry(5432, "database"), entry(700, "dev"), entry(5173, "dev", true), entry(3000, "dev", true)]
    .sort(byUsefulness).map(({ port }) => port);
  assert.deepEqual(sorted, [3000, 5173, 5432, 700, 900, 135]);
});

test("databases, containers and system programs are recognised by name", () => {
  assert.equal(databaseName("postgres.exe"), "PostgreSQL");
  assert.equal(databaseName("sqlservr.exe"), "SQL Server");
  assert.equal(databaseName("node.exe"), null);
  assert.equal(containerHost("com.docker.backend.exe"), "docker");
  assert.equal(containerHost("wslrelay.exe"), "wsl");
  assert.ok(isSystemProcess(900, "svchost.exe", null, "win32"));
  assert.ok(isSystemProcess(900, "odd.exe", "C:\\Windows\\System32\\odd.exe", "win32"));
  assert.ok(!isSystemProcess(900, "node.exe", "C:\\Program Files\\nodejs\\node.exe", "win32"));
  assert.ok(isSystemProcess(500, "ControlCenter", "/System/Library/CoreServices/ControlCenter.app/Contents/MacOS/ControlCenter", "darwin"));
  assert.ok(!isSystemProcess(0, "", null, "linux"), "an unknown owner is not a system process");
});

test("a project is the nearest folder with a marker, never the home folder", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "portpane-home-"));
  const make = (folder: string, file?: string) => {
    mkdirSync(path.join(home, folder), { recursive: true });
    if (file) writeFileSync(path.join(home, folder, file), "");
  };
  make(".", "package.json");
  make("code/shop/src/deep");
  make("code/shop", "package.json");
  make("code/api/bin/Debug");
  make("code/api", "Api.csproj");
  make("notes");
  const name = (folder: string) => findProject(path.join(home, folder), home)?.name ?? null;
  assert.equal(name("code/shop/src/deep"), "shop");
  assert.equal(name("code/api/bin/Debug"), "api");
  assert.equal(name("notes"), null);
  assert.equal(findProject(null, home), null);
});
