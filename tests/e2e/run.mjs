// Drives the real app through its own window and checks the promises in the spec.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium } from "playwright-core";
import * as servers from "./servers.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
// --app=<file> tests one specific packaged app, for example an installed copy.
const appFile = process.argv.find((arg) => arg.startsWith("--app="))?.slice(6);
const packaged = !!appFile || process.argv.includes("--packaged");
const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7);
const shots = path.join(root, "tests", "results", packaged ? "packaged" : "dev");
mkdirSync(shots, { recursive: true });

function command() {
  if (appFile) return [appFile, []];
  if (!packaged) return [createRequire(import.meta.url)("electron"), [root]];
  const release = path.join(root, "release");
  const file = readdirSync(release).flatMap((folder) => [
    path.join(release, folder, "PortPane.exe"),
    path.join(release, folder, "PortPane.app", "Contents", "MacOS", "PortPane"),
    path.join(release, folder, "portpane"),
  ]).find(existsSync);
  if (!file) throw new Error("No packaged app. Run: npm run package");
  return [file, []];
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, test, ms = 10_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await wait(60)) {
    try {
      const value = await test();
      if (value) return value;
    } catch (error) {
      last = error;
    }
  }
  throw new Error(`Waited ${ms} ms for: ${what}${last ? ` (${last.message})` : ""}`);
}

/** Starts PortPane with its own empty data folder, unless one is given. */
async function launch(data) {
  mkdirSync(data, { recursive: true });
  const portFile = path.join(data, "DevToolsActivePort");
  writeFileSync(portFile, "");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const [file, args] = command();
  const child = spawn(file, [...args, "--remote-debugging-port=0", `--user-data-dir=${data}`], { env, stdio: ["ignore", "ignore", "pipe"] });
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += chunk));
  const port = await until("the app to start", () => Number(readFileSync(portFile, "utf8").split("\n")[0]), 20_000)
    .catch((error) => { throw new Error(`${error.message}\n${errors}`); });
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const pages = () => browser.contexts().flatMap((context) => context.pages());
  const ui = await until("the app window", () => pages().find((page) => page.url().startsWith("app://")));
  ui.setDefaultTimeout(5000);
  // The test driver pins the colour scheme by default; let the app decide.
  await ui.emulateMedia({ colorScheme: null });
  await ui.waitForSelector(".port", { timeout: 10_000 });
  const app = {
    ui, pages, child, errors: () => errors,
    page: (port, ms) => until(`a page on port ${port}`, () => pages().find((page) => new URL(page.url()).port === String(port)), ms),
    row: (port) => ui.locator(".port", { has: ui.locator(".number", { hasText: new RegExp(`^${port}$`) }) }),
    state: () => ui.evaluate(() => window.portpane.getState()),
    shot: (name) => ui.screenshot({ path: path.join(shots, `${name}.png`) }).catch(() => {}),
    async close() {
      const gone = new Promise((done) => child.once("exit", done));
      await ui.evaluate(() => window.close()).catch(() => {});
      await Promise.race([gone, wait(5000).then(() => child.kill())]);
      await browser.close().catch(() => {});
    },
  };
  return app;
}

const tests = [];
const test = (name, run) => tests.push({ name, run });
const data = path.join(servers.work, "app-data");
const ports = Object.fromEntries(await Promise.all(
  ["vite", "api", "form", "secure", "keeper", "lan"].map(async (name) => [name, await servers.freePort()]),
));
let app;

test("Ports show their project name within 3 seconds", async () => {
  servers.startVite(servers.viteProject("shop-web"), ports.vite);
  servers.startForm(servers.formProject("shop-api"), ports.api);
  await Promise.all([servers.listening(ports.vite), servers.listening(ports.api)]);
  const begin = Date.now();
  await until("both names", async () =>
    (await app.row(ports.vite).locator(".name").innerText()) === "shop-web" &&
    (await app.row(ports.api).locator(".name").innerText()) === "shop-api", 3000);
  return `${Date.now() - begin} ms`;
});

test("A Vite page opens in the app and hot reload works", async () => {
  await until("Vite to be seen as a web server", async () => (await app.state()).ports.find((p) => p.port === ports.vite)?.web);
  await app.row(ports.vite).click();
  const page = await app.page(ports.vite);
  await until("the first text", async () => (await page.innerText("#app")) === "before edit");
  const loadedAt = await page.evaluate(() => window.loadedAt);
  writeFileSync(path.join(servers.work, "shop-web", "message.js"), `export const message = "after edit";`);
  await until("the edited text", async () => (await page.innerText("#app")) === "after edit");
  assert.equal(await page.evaluate(() => window.loadedAt), loadedAt, "the page must not reload");
});

test("Switching tabs keeps text typed into a form", async () => {
  servers.startForm(servers.formProject("form-app"), ports.form);
  await app.row(ports.form).click({ timeout: 6000 });
  const page = await app.page(ports.form);
  await page.fill("#note", "still here");
  const loads = async () => (await fetch(`http://127.0.0.1:${ports.form}/loads`)).text();
  const before = await loads();
  await app.row(ports.vite).click();
  await until("the other tab", async () => (await app.state()).selected.port === ports.vite);
  await app.ui.locator(".tab-name", { hasText: "form-app" }).click();
  await until("this tab again", async () => (await app.state()).selected.port === ports.form);
  assert.equal(await page.inputValue("#note"), "still here");
  assert.equal(await loads(), before, "the page must not load again");
});

test("The page sits exactly inside its frame, also at mobile width", async () => {
  const page = await app.page(ports.form);
  const size = () => page.evaluate(() => [innerWidth, innerHeight]);
  const stage = await app.ui.getByTestId("stage").boundingBox();
  await until("full width", async () => Math.abs((await size())[0] - stage.width) <= 1);
  await app.ui.getByRole("button", { name: "Mobile", exact: true }).click();
  await until("390 px", async () => (await size())[0] === 390);
  await app.shot("mobile");
  await app.ui.getByRole("button", { name: "Tablet", exact: true }).click();
  await until("768 px", async () => (await size())[0] === Math.min(768, Math.round(stage.width)));
  await app.ui.getByRole("button", { name: "Desktop", exact: true }).click();
  await until("full width again", async () => Math.abs((await size())[0] - stage.width) <= 1);
});

test("The address bar opens another path, then back and forward work", async () => {
  const page = await app.page(ports.form);
  const address = app.ui.getByRole("textbox", { name: "Địa chỉ" });
  await address.fill("/cart");
  await address.press("Enter");
  await until("/cart", async () => (await page.innerText("#path")) === "/cart");
  assert.equal(await address.inputValue(), `localhost:${ports.form}/cart`);
  await app.ui.getByRole("button", { name: "Lùi", exact: true }).click();
  await until("the first page", async () => (await page.innerText("#path")) === "/");
  await app.ui.getByRole("button", { name: "Tiến", exact: true }).click();
  await until("/cart again", async () => (await page.innerText("#path")) === "/cart");
  await address.fill("file:///etc/passwd");
  await address.press("Enter");
  await until("a refusal", async () => (await address.getAttribute("aria-invalid")) === "true");
  await address.press("Escape");
  assert.match(page.url(), /\/cart$/);
});

test("An outside address that fails is an error, not a stopped server", async () => {
  const address = app.ui.getByRole("textbox", { name: "Địa chỉ" });
  await address.fill("http://portpane.invalid/");
  await address.press("Enter");
  await app.ui.getByText("Trang này không mở được").waitFor();
  await address.fill(`localhost:${ports.form}/cart`);
  await address.press("Enter");
  await until("the local page again", async () => (await app.state()).tabs.find((t) => t.port === ports.form).status === "ready");
});

test("F12 opens DevTools of the right tab", async () => {
  const page = await app.page(ports.form);
  // Simulated keys skip the app's own key handling, so this uses the button.
  // Which keys count as shortcuts is covered in tests/unit.
  await app.ui.getByRole("button", { name: "F12", exact: true }).click();
  await until("DevTools", async () => (await app.state()).tabs.find((t) => t.port === ports.form).devTools);
  const others = (await app.state()).tabs.filter((t) => t.port !== ports.form);
  assert.ok(others.every((t) => !t.devTools));
  const tools = await until("the DevTools page", () => app.pages().find((p) => p.url().startsWith("devtools://")));
  const inspected = await until("the inspected address", () => tools.evaluate(() =>
    import("devtools://devtools/bundled/core/sdk/sdk.js").then((sdk) => sdk.TargetManager.TargetManager.instance().primaryPageTarget()?.inspectedURL())));
  assert.equal(inspected, page.url());
  await app.ui.getByRole("button", { name: "F12", exact: true }).click();
  await until("DevTools to close", async () => !(await app.state()).tabs.find((t) => t.port === ports.form).devTools);
});

test("An HTTPS page with an unknown certificate asks first, and can be revoked", async () => {
  const folder = servers.secureProject("secure-api");
  if (!folder) return "skipped: openssl is not installed";
  servers.start(folder, ["src/server.mjs"], { PORT: String(ports.secure) });
  await until("HTTPS to be recognised", async () => (await app.state()).ports.find((p) => p.port === ports.secure)?.web === "https");
  await app.row(ports.secure).click();
  await app.ui.getByText("chưa được tin cậy").waitFor();
  await app.shot("certificate");
  await app.ui.getByRole("button", { name: "Vẫn mở trang", exact: true }).click();
  const page = await app.page(ports.secure);
  await until("the secure page", async () => (await page.innerText("h1")) === "secure page");
  await app.ui.getByRole("button", { name: "Cài đặt", exact: true }).click();
  await app.ui.getByRole("button", { name: "Bỏ tin cậy", exact: true }).click();
  await until("no trusted hosts", async () => (await app.state()).trusted.length === 0);
  await app.ui.getByRole("button", { name: "Xong", exact: true }).click();
  await app.ui.getByText("chưa được tin cậy").first().waitFor();
});

test("Stopping a port asks first, then the tab waits and reloads by itself", async () => {
  await app.row(ports.form).click();
  await app.ui.getByRole("button", { name: `Tắt port ${ports.form}`, exact: true }).click();
  const dialog = app.ui.getByRole("dialog");
  const { pid } = (await app.state()).ports.find((p) => p.port === ports.form);
  assert.match(await dialog.innerText(), new RegExp(`form-app đang chạy bằng node, PID ${pid}`));
  await app.shot("stop");
  await dialog.getByRole("button", { name: "Huỷ", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await servers.listening(ports.form, 1000);
  await app.ui.getByRole("button", { name: `Tắt port ${ports.form}`, exact: true }).click();
  await dialog.getByRole("button", { name: `Tắt port ${ports.form}`, exact: true }).click();
  await app.ui.getByText(`Đang chờ port ${ports.form} chạy lại`).waitFor();
  assert.throws(() => process.kill(pid, 0), "the process must be gone");
  assert.equal(await app.row(ports.form).count(), 0);
  // About as fast as a person can start it again. That is not a respawn.
  await wait(2000);
  servers.startForm(path.join(servers.work, "form-app"), ports.form);
  await until("the page to come back", async () => (await app.state()).tabs.find((t) => t.port === ports.form).status === "ready");
  assert.equal(await (await app.page(ports.form)).innerText("#path"), "/cart");
  assert.equal((await app.state()).respawn, null);
});

test("A server restarted by PM2 is reported, with who did it", async () => {
  servers.startKeeper("notify-worker", ports.keeper);
  const row = app.row(ports.keeper);
  await row.click({ timeout: 6000 });
  await app.ui.getByRole("button", { name: `Tắt port ${ports.keeper}`, exact: true }).click();
  await app.ui.getByRole("dialog").getByRole("button", { name: `Tắt port ${ports.keeper}`, exact: true }).click();
  const notice = app.ui.locator(".notice");
  await notice.waitFor({ timeout: 8000 });
  assert.match(await notice.innerText(), /vừa bị chiếm lại\s+PM2 đã khởi động lại notify-worker với PID \d+/);
  await app.shot("respawn");
  await notice.getByRole("button", { name: "Đóng", exact: true }).click();
  await notice.waitFor({ state: "detached" });
});

test("System processes have no stop button", async () => {
  await app.ui.getByRole("button", { name: "Hiện port hệ thống", exact: true }).click();
  const system = (await app.state()).ports.filter((p) => p.kind === "system");
  if (!system.length) return "skipped: this machine shows no system ports";
  await app.row(system[0].port).first().click();
  await app.ui.getByText("Process của hệ điều hành").waitFor();
  assert.equal(await app.ui.getByRole("button", { name: /^Tắt port/ }).count(), 0);
  const answer = await app.ui.evaluate(({ port, pid }) => window.portpane.stopPort(port, pid), system[0]);
  assert.equal(answer, "not-allowed", "the main process must refuse too");
  await app.ui.getByRole("button", { name: "Ẩn port hệ thống", exact: true }).click();
});

test("A page in a tab cannot reach the app or use camera, location and notifications", async () => {
  await app.row(ports.form).click();
  const page = await app.page(ports.form);
  const reach = await page.evaluate(() => [typeof window.portpane, typeof require, typeof process, typeof module]);
  assert.deepEqual(reach, ["undefined", "undefined", "undefined", "undefined"]);
  const answers = await page.evaluate(async () => [
    await Notification.requestPermission(),
    await navigator.mediaDevices.getUserMedia({ video: true }).then(() => "granted", (error) => error.name),
    (await navigator.permissions.query({ name: "geolocation" })).state,
  ]);
  assert.deepEqual(answers, ["denied", "NotAllowedError", "denied"]);
});

test("Search says when a port is free, and marks ports open to the network", async () => {
  servers.startForm(servers.formProject("open-app"), ports.lan, "0.0.0.0");
  await app.row(ports.lan).locator(".lan").waitFor({ timeout: 6000 });
  assert.equal(await app.row(ports.form).locator(".lan").count(), 0);
  const search = app.ui.getByRole("searchbox");
  const free = await servers.freePort();
  await search.fill(String(free));
  await app.ui.getByText(`Port ${free} đang trống`).waitFor();
  await search.fill("shop-w");
  await until("one match", async () => (await app.ui.locator(".port").count()) === 1);
  await search.press("Escape");
});

test("Settings change the theme at once", async () => {
  await app.ui.getByRole("button", { name: "Cài đặt", exact: true }).click();
  await app.ui.getByRole("button", { name: "Tối", exact: true }).click();
  await until("dark colours", () => app.ui.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches));
  await app.shot("settings-dark");
  await app.ui.getByRole("button", { name: "Sáng", exact: true }).click();
  await until("light colours", () => app.ui.evaluate(() => !matchMedia("(prefers-color-scheme: dark)").matches));
  await app.ui.keyboard.press("Escape");
  await app.ui.getByRole("dialog").waitFor({ state: "detached" });
});

test("Tabs come back after a restart, unless that is switched off", async () => {
  await app.row(ports.form).click();
  const before = (await app.state()).tabs.map((t) => t.port);
  await wait(500);
  await app.close();
  app = await launch(data);
  assert.deepEqual((await app.state()).tabs.map((t) => t.port), before);
  await until("the last page", async () => (await app.state()).tabs.find((t) => t.port === ports.form).status === "ready");
  await app.shot("restored");
  await app.ui.evaluate(() => window.portpane.updateSettings({ restoreTabs: false }));
  await wait(500);
  await app.close();
  app = await launch(data);
  assert.deepEqual((await app.state()).tabs, []);
  await app.ui.getByText("Chọn một port để xem").waitFor();
  await app.shot("first");
});

let failed = 0;
const started = Date.now();
try {
  app = await launch(data);
  for (const { name, run } of tests) {
    if (only && !name.toLowerCase().includes(only.toLowerCase())) continue;
    const begin = Date.now();
    try {
      const note = await run();
      console.log(`${String(note ?? "").startsWith("skipped") ? "SKIP" : "PASS"}  ${name} (${note ?? `${Date.now() - begin} ms`})`);
    } catch (error) {
      failed += 1;
      console.log(`FAIL  ${name}\n      ${error.message.split("\n").slice(0, 4).join("\n      ")}`);
      await app.shot(`failed-${failed}`);
      // Leave no dialog or search text behind for the next test.
      await app.ui.keyboard.press("Escape").catch(() => {});
      await app.ui.getByRole("searchbox").fill("", { timeout: 500 }).catch(() => {});
    }
  }
  const noise = app.errors().split("\n").filter((line) => line.trim() && !/DevTools listening|cache|GPU|ERROR:.*(gpu|ssl|network)/i.test(line));
  if (noise.length) console.log(`\nMessages from the app:\n${noise.slice(0, 15).join("\n")}`);
} catch (error) {
  failed += 1;
  console.log(`FAIL  The app did not start\n      ${error.message}`);
} finally {
  await app?.close();
  await servers.stopAll([ports.keeper]);
}
console.log(`\n${failed ? `${failed} failed` : "All passed"} in ${Math.round((Date.now() - started) / 1000)} s`);
process.exit(failed ? 1 : 0);
