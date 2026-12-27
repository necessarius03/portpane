import assert from "node:assert/strict";
import { test } from "node:test";
import type { Kind, Port, State } from "./backend.ts";
import { answer, groupsOf, obstacle, rowsOf, shortFolder, uptime } from "./list.ts";

const port = (number: number, more: Partial<Port> = {}): Port => ({
  port: number, pid: number + 1, name: `app-${number}`, process: "node", kind: "project", stop: "yes", web: "http",
  folder: null, command: "", startedAt: 0, children: 0, openToLan: false, lanAddress: null, ...more,
});
const state = (ports: Port[], scanned = true) => ({ ports, scanned }) as State;
const none = new Set<Kind>();
const ports = [port(3000), port(5432, { kind: "database", name: "PostgreSQL" }), port(135, { kind: "system", process: "svchost" })];

test("system ports stay out until asked for", () => {
  assert.deepEqual(rowsOf(ports, [], false).map((row) => row.entry.port), [3000, 5432]);
  assert.deepEqual(rowsOf(ports, [], true).map((row) => row.entry.port), [135, 3000, 5432]);
});

test("a stopped row keeps its place until someone takes the port", () => {
  const ghosts = [{ entry: port(4000), done: true }];
  assert.deepEqual(rowsOf(ports, ghosts, false).map((row) => [row.entry.port, row.ghost]), [[3000, undefined], [4000, "stopped"], [5432, undefined]]);
  const again = rowsOf([...ports, port(4000, { pid: 9 })], ghosts, false).filter((row) => row.entry.port === 4000);
  assert.deepEqual(again.map((row) => [row.entry.pid, row.ghost]), [[9, undefined]]);
});

test("stopped rows are not counted, and a search opens closed groups", () => {
  const rows = rowsOf(ports, [{ entry: port(4000), done: true }], false);
  assert.deepEqual(groupsOf(rows, "", new Set<Kind>(["database"])).map((g) => [g.title, g.count, g.open]), [["Projects", 1, true], ["Databases", 1, false]]);
  assert.deepEqual(groupsOf(rows, "postgres", new Set<Kind>(["database"])).map((g) => [g.title, g.open]), [["Databases", true]]);
});

test("searching a number tells whether the port is free", () => {
  const ask = (query: string, list = ports) => answer(query, groupsOf(rowsOf(list, [], false), query, none), state(list))?.title ?? null;
  assert.equal(ask("3100"), "Port 3100 is free");
  assert.equal(ask("3000"), null);
  assert.equal(ask("135"), "Port 135 is in use", "a hidden system port is not free");
  assert.equal(ask("300"), null, "still typing");
  assert.equal(ask("3100", [port(31000)]), "Port 3100 is free", "31000 matches too, but is another port");
  assert.equal(ask("99999"), "Nothing found");
  assert.equal(ask("zzz"), "Nothing found");
  assert.equal(ask("", []), "No ports yet");
});

test("short texts", () => {
  assert.equal(uptime(null), "");
  assert.deepEqual([30, 60 * 5, 3600 * 3, 86400, 86400 * 2].map((s) => uptime(0, s * 1000)), ["just now", "5 min", "3 hr", "1 day", "2 days"]);
  assert.equal(shortFolder("C:\\Users\\MSI PC\\code\\shop"), "~\\code\\shop");
  assert.equal(shortFolder("D:\\code"), "D:\\code");
  assert.equal(obstacle(port(1, { stop: "docker" }), false), "Stop its container in Docker");
  assert.equal(obstacle(port(1), false), null);
});
