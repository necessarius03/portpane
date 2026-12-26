import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { needsBrowser, parseAddress } from "../../src/main/address.ts";
import { shortcutOf } from "../../src/main/shortcuts.ts";
import { refusal } from "../../src/main/stop-port.ts";
import { defaults, parseSaved, Store } from "../../src/main/store.ts";
import { uptime } from "../../src/renderer/text.ts";
import { placeViews } from "../../src/shared/layout.ts";
import type { PortEntry } from "../../src/shared/types.ts";

const entry: PortEntry = {
  port: 3000, pid: 50, name: "shop", processName: "node", folder: null, startedAt: 1000, childCount: 0,
  isProject: true, lan: false, kind: "dev", web: "http", urlHost: "localhost", host: null,
};
const table = new Map([[50, { parent: 1, name: "node" }], [60, { parent: 1, name: "portpane" }]]);
const now = { listening: true, startedAt: 1000, table };

test("a port is only stopped when it is still the same process", () => {
  assert.equal(refusal(entry, now, 60), null);
  assert.equal(refusal(entry, { ...now, startedAt: 2000 }, 60), "gone", "the PID now belongs to another process");
  assert.equal(refusal(entry, { ...now, listening: false }, 60), "gone");
  assert.equal(refusal(entry, { ...now, table: new Map() }, 60), "gone");
});

test("system, container and own processes are never stopped", () => {
  assert.equal(refusal({ ...entry, kind: "system" }, now, 60), "not-allowed");
  assert.equal(refusal({ ...entry, host: "docker" }, now, 60), "not-allowed");
  assert.equal(refusal(entry, now, 50), "not-allowed");
  assert.equal(refusal({ ...entry, pid: 0 }, now, 60), "needs-admin");
});

test("typed addresses become full URLs, and only web addresses", () => {
  const base = "https://localhost:3000/a";
  assert.equal(parseAddress("/cart?x=1", base), "https://localhost:3000/cart?x=1");
  assert.equal(parseAddress("localhost:3000/b", base), "https://localhost:3000/b");
  assert.equal(parseAddress("localhost:5173", base), "http://localhost:5173/");
  assert.equal(parseAddress("8080", base), "http://localhost:8080/");
  assert.equal(parseAddress("[::1]:4000/x", base), "http://[::1]:4000/x");
  assert.equal(parseAddress("example.com", base), "https://example.com/");
  for (const bad of ["", "  ", "file:///etc/passwd", "javascript:alert(1)", "app://portpane/", "99999"]) {
    assert.equal(parseAddress(bad, base), null, bad);
  }
});

test("Google sign-in goes to the browser", () => {
  assert.ok(needsBrowser("https://accounts.google.com/o/oauth2/v2/auth?x"));
  assert.ok(!needsBrowser("https://accounts.google.com.evil.test/"));
  assert.ok(!needsBrowser("http://localhost:3000/accounts.google.com"));
});

test("shortcuts", () => {
  const key = (key: string, more = {}) => ({ type: "keyDown", key, code: "", control: false, meta: false, alt: false, shift: false, ...more });
  assert.equal(shortcutOf(key("F12"), "win32"), "devtools");
  assert.equal(shortcutOf(key("i", { code: "KeyI", meta: true, alt: true }), "darwin"), "devtools");
  assert.equal(shortcutOf(key("r", { control: true }), "win32"), "reload");
  assert.equal(shortcutOf(key("r", { control: true }), "darwin"), null);
  assert.equal(shortcutOf(key("r", { meta: true }), "darwin"), "reload");
  assert.equal(shortcutOf(key("r"), "win32"), null);
  assert.equal(shortcutOf({ ...key("F12"), type: "keyUp" }, "win32"), null);
});

test("a damaged settings file never breaks the app", () => {
  assert.deepEqual(parseSaved("not json"), defaults());
  assert.deepEqual(parseSaved("[]"), defaults());
  const saved = parseSaved(JSON.stringify({
    settings: { theme: "pink", showSystem: true },
    tabs: [{ port: 3000, name: "a", url: "http://localhost:3000/" }, { port: 1, name: "b", url: "file:///x" }, { port: 70000, name: "c", url: "http://x/" }],
    trusted: { "localhost:1": "abc", "localhost:2": 5 },
    window: { x: 1 },
  }));
  assert.deepEqual(saved.settings, { theme: "system", restoreTabs: true, showSystem: true });
  assert.deepEqual(saved.tabs.map((tab) => tab.port), [3000]);
  assert.deepEqual(saved.trusted, { "localhost:1": "abc" });
  assert.equal(saved.window, null);
});

test("settings are written once, not again when nothing changed", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "portpane-store-"));
  const file = path.join(folder, "portpane.json");
  const store = new Store(folder);
  store.data.settings.theme = "dark";
  store.flush();
  const { mtimeNs } = statSync(file, { bigint: true });
  store.flush();
  assert.equal(statSync(file, { bigint: true }).mtimeNs, mtimeNs);
  assert.equal(parseSaved(readFileSync(file, "utf8")).settings.theme, "dark");
  assert.equal(new Store(folder).data.settings.theme, "dark");
});

test("the page and its DevTools never overlap", () => {
  const stage = { x: 340, y: 90, width: 1000, height: 700 };
  const { page, devTools } = placeViews(stage, "desktop", true);
  assert.ok(devTools && page.y + page.height < devTools.y);
  assert.equal(devTools.y + devTools.height, stage.y + stage.height);
  assert.equal(placeViews(stage, "mobile", false).page.width, 390);
  assert.equal(placeViews({ ...stage, width: 500 }, "tablet", false).page.width, 500);
});

test("running time reads naturally", () => {
  const at = (minutes: number) => uptime(0, minutes * 60_000);
  assert.deepEqual([at(0.5), at(5), at(59), at(60), at(1439), at(1440), at(5000)],
    ["vừa xong", "5 phút", "59 phút", "1 giờ", "23 giờ", "1 ngày", "3 ngày"]);
  assert.equal(uptime(null), "");
});
