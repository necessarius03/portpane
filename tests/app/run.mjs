// Drives the real Windows app through its own window and checks the promises in
// the spec. Run `npm run build` first. Options: --app=<file>, --only=<words>,
// --browser (also opens one page in your default browser).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright-core";
import * as servers from "./servers.mjs";

const root = path.resolve(import.meta.dirname, "..", "..");
const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const file = option("app") ?? path.join(root, "src-tauri", "target", "release", "portpane.exe");
const shots = path.join(root, "tests", "results", "app");
mkdirSync(shots, { recursive: true });

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(what, test, ms = 8000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await wait(40)) {
    try {
      const value = await test();
      if (value) return value;
    } catch (error) { last = error; }
  }
  throw new Error(`Waited ${ms} ms for: ${what}${last ? ` (${last.message})` : ""}`);
}

async function launch(data = path.join(servers.work, "data")) {
  // An app that runs as admin ignores the variables below since WebView2 150.
  // CI does run as admin, so it sets a fixed port for this app in the registry.
  const debug = Number(process.env.PORTPANE_TEST_DEBUG_PORT) || (await servers.freePort());
  const begin = Date.now();
  const child = spawn(file, [], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, PORTPANE_DATA_DIR: data, WEBVIEW2_USER_DATA_FOLDER: path.join(data, "web"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debug}` },
  });
  let errors = "";
  child.stderr.on("data", (part) => (errors += part));
  let exited = false;
  child.once("exit", () => (exited = true));
  const browser = await until("the app window", async () => {
    if (exited) throw Object.assign(new Error(`the app closed at once. Is PortPane already open? ${errors}`));
    return chromium.connectOverCDP(`http://127.0.0.1:${debug}`);
  }, 20_000);
  const ui = await until("the page", () => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes("tauri.localhost")));
  ui.setDefaultTimeout(4000);
  const problems = [];
  ui.on("pageerror", (error) => problems.push(error.message));
  ui.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  await ui.emulateMedia({ colorScheme: null });
  // Not a row: a clean machine may have no port worth showing yet.
  await ui.waitForSelector(".group, .message").catch(async (error) => {
    await ui.screenshot({ path: path.join(shots, "failed-start.png") }).catch(() => {});
    throw error;
  });
  return {
    ui, child, problems, data, startup: Date.now() - begin,
    row: (port) => ui.locator(`.row[data-port="${port}"]`),
    invoke: (command, args) => ui.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a).then((ok) => ({ ok }), (error) => ({ error: String(error) })), [command, args]),
    entry: async (port) => (await ui.evaluate(() => window.__TAURI_INTERNALS__.invoke("get_state"))).ports.find((e) => e.port === port),
    heights: () => ui.evaluate(() => ({
      rows: [...new Set([...document.querySelectorAll(".row")].map((r) => r.getBoundingClientRect().height))],
      list: document.querySelector(".list").getBoundingClientRect().height,
    })),
    shot: (name) => ui.screenshot({ path: path.join(shots, `${name}.png`) }),
    away: () => ui.mouse.move(170, 15),
    async close() {
      const gone = new Promise((done) => child.once("exit", done));
      // Asks the window to close, as its own close button does.
      spawn("taskkill", ["/PID", String(child.pid)], { stdio: "ignore", windowsHide: true });
      const polite = await Promise.race([gone.then(() => true), wait(5000).then(() => false)]);
      if (!polite) child.kill();
      await browser.close().catch(() => {});
      return polite;
    },
  };
}

const answers = async (port) => new Promise((done) => {
  http.get({ host: "127.0.0.1", port, timeout: 1000 }, (r) => (r.resume(), done(true))).on("error", () => done(false));
});

const P = {};
for (const name of ["shop", "vite", "lan", "tree", "secure", "kept", "again", "long", "keys"]) P[name] = await servers.freePort();
const folders = {
  shop: servers.formProject("shop-web"),
  lan: servers.formProject("admin-portal"),
  again: servers.formProject("dev-server"),
  keys: servers.formProject("keyboard"),
  long: servers.project("một-project-có-tên-rất-dài-để-xem-dòng-có-bị-vỡ-không", { "src/server.mjs": `import http from "node:http"; http.createServer((q, r) => r.end("ok")).listen(Number(process.env.PORT), "127.0.0.1");` }),
  tree: servers.project("tree", { "src/server.mjs": `
import http from "node:http"; import { spawn } from "node:child_process"; import fs from "node:fs";
const kids = [1, 2].map(() => spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore", windowsHide: true }).pid);
fs.writeFileSync("kids.json", JSON.stringify(kids));
http.createServer((q, r) => r.end("ok")).listen(Number(process.env.PORT), "127.0.0.1");` }),
};
const running = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

const only = option("only");
const results = [];
let app;
async function check(name, test) {
  if (only && !name.includes(only)) return;
  const begin = Date.now();
  try {
    await test();
    results.push(true);
    console.log(`ok   ${name} (${Date.now() - begin} ms)`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL ${name}\n     ${String(error.message).split("\n").slice(0, 6).join("\n     ")}`);
    await app?.shot(`failed-${results.length}`).catch(() => {});
    await app?.ui.keyboard.press("Escape").catch(() => {});
    await app?.ui.keyboard.press("Escape").catch(() => {});
  }
}

try {
  app = await launch();
  console.log(`started in ${app.startup} ms`);
  const { ui, row } = app;

  await check("new servers show within 3 seconds, named after their project", async () => {
    const begin = Date.now();
    servers.startForm(folders.shop, P.shop);
    servers.startVite(servers.viteProject("vite-shop"), P.vite);
    servers.startForm(folders.lan, P.lan, "0.0.0.0");
    servers.start(folders.tree, ["src/server.mjs"], { PORT: String(P.tree) });
    servers.start(folders.long, ["src/server.mjs", "--mode", "development", "x".repeat(300)], { PORT: String(P.long) });
    servers.startForm(folders.again, P.again);
    servers.startForm(folders.keys, P.keys);
    servers.start(servers.secureProject("secure-api"), ["src/server.mjs"], { PORT: String(P.secure) });
    servers.startKeeper("notify-worker", P.kept);
    await servers.listening(P.shop);
    await row(P.shop).waitFor({ timeout: 3000 });
    assert.match(await row(P.shop).innerText(), /shop-web/);
    console.log(`     shown ${Date.now() - begin} ms after the start command`);
    await servers.listening(P.vite);
    await row(P.vite).waitFor({ timeout: 3000 });
    assert.match(await row(P.vite).innerText(), /vite-shop/);
  });

  await check("web pages are recognised, http and https", async () => {
    await until("https", async () => (await app.entry(P.secure))?.web === "https");
    await until("http", async () => (await app.entry(P.shop))?.web === "http" && (await app.entry(P.vite))?.web === "http");
  });

  await check("no row changes height while asking, cancelling or stopping", async () => {
    await app.away();
    const before = await app.heights();
    assert.deepEqual(before.rows, [34]);
    await app.shot("list");
    await row(P.tree).hover();
    await app.shot("hover");
    await row(P.tree).getByTitle("Stop port").click();
    assert.deepEqual(await app.heights(), before);
    assert.match(await row(P.tree).innerText(), /\+2 processes/);
    await app.shot("asking");
    await row(P.tree).getByTitle("Cancel").click();
    assert.equal(await row(P.tree).getAttribute("data-state"), "idle");
    assert.deepEqual(await app.heights(), before);
    // Only the shot of a real window: nothing is wider than it either.
    assert.ok(await ui.evaluate(() => document.querySelector(".list").scrollWidth <= document.querySelector(".list").clientWidth));
  });

  await check("a double click on stop cancels, leaving the row cancels, Esc cancels", async () => {
    await row(P.shop).hover();
    await row(P.shop).getByTitle("Stop port").dblclick();
    assert.equal(await row(P.shop).getAttribute("data-state"), "idle");
    await row(P.shop).getByTitle("Stop port").click();
    assert.equal(await row(P.shop).getAttribute("data-state"), "asking");
    await app.away();
    assert.equal(await row(P.shop).getAttribute("data-state"), "idle");
    await row(P.shop).hover();
    await row(P.shop).getByTitle("Stop port").click();
    await ui.keyboard.press("Escape");
    assert.equal(await row(P.shop).getAttribute("data-state"), "idle");
    assert.ok(await answers(P.shop));
  });

  await check("details show process, PID, folder and command, and fit the window", async () => {
    const entry = await app.entry(P.shop);
    await row(P.shop).locator(".row-main").click();
    const text = await ui.locator(".detail").innerText();
    for (const part of [String(P.shop), "shop-web", `node, PID ${entry.pid}`, "This machine only", "server.mjs"]) assert.ok(text.includes(part), `${part} in ${text}`);
    assert.ok(text.includes(path.basename(folders.shop)));
    await wait(250);
    await app.shot("detail");
    await ui.locator(".back").click();
    await row(P.long).locator(".row-main").click();
    await wait(250);
    const fits = await ui.evaluate(() => { const b = document.querySelector(".detail-body"); return [b.scrollHeight, b.clientHeight, b.scrollWidth, b.clientWidth]; });
    assert.ok(fits[0] <= fits[1] && fits[2] <= fits[3], `content ${fits}`);
    await app.shot("detail-long");
    await ui.keyboard.press("Escape");
    assert.equal(await ui.locator(".detail").count(), 0);
  });

  await check("a port open to the network is marked, with its address", async () => {
    assert.match(await row(P.lan).innerText(), /LAN/);
    await row(P.lan).locator(".row-main").click();
    const text = await ui.locator(".detail").innerText();
    assert.match(text, new RegExp(`Open to your network\\s+[\\d.]+:${P.lan}|When you are online`));
    await ui.keyboard.press("Escape");
  });

  await check("the list keeps its scroll position behind the details", async () => {
    await ui.evaluate(() => { document.querySelector(".list").scrollTop = 40; });
    const top = await ui.evaluate(() => document.querySelector(".list").scrollTop);
    await row(P.long).locator(".row-main").click();
    await ui.locator(".back").click();
    await wait(2300);
    assert.equal(await ui.evaluate(() => document.querySelector(".list").scrollTop), top);
  });

  await check("search finds by name, and says when a port is free", async () => {
    await ui.getByRole("searchbox").fill("shop-web");
    assert.equal(await ui.locator(".row").count(), 1);
    const free = await servers.freePort();
    await ui.getByRole("searchbox").fill(String(free));
    assert.match(await ui.locator(".message").innerText(), new RegExp(`Port ${free} is free`));
    await app.shot("free");
    await ui.getByRole("searchbox").fill("135");
    assert.doesNotMatch(await ui.locator(".list").innerText(), /Port 135 is free/);
    await ui.keyboard.press("Escape");
    assert.equal(await ui.getByRole("searchbox").inputValue(), "");
  });

  await check("the keyboard alone can ask, cancel and stop", async () => {
    await app.away();
    await ui.getByRole("searchbox").focus();
    const here = () => ui.evaluate((port) => !!document.activeElement.closest(`.row[data-port="${port}"]`) && "ask" in document.activeElement.dataset, P.keys);
    for (let i = 0; i < 60 && !(await here()); i++) await ui.keyboard.press("Tab");
    await app.shot("keyboard");
    await ui.keyboard.press("Enter");
    assert.equal(await row(P.keys).getAttribute("data-state"), "asking");
    await ui.keyboard.press("Enter"); // The focus is on Cancel, so a second Enter does no harm.
    assert.equal(await row(P.keys).getAttribute("data-state"), "idle");
    assert.ok(await here(), "Cancel gives the focus back to the stop button");
    await ui.keyboard.press("Enter");
    await ui.keyboard.press("Shift+Tab");
    await ui.keyboard.press("Enter");
    await until("the server to stop", async () => !(await answers(P.keys)));
  });

  await check("stopping ends the whole tree, and the port is free at once", async () => {
    const { pid } = await app.entry(P.tree);
    const kids = JSON.parse(readFileSync(path.join(folders.tree, "kids.json"), "utf8"));
    assert.ok(kids.every(running));
    const before = await app.heights();
    await row(P.tree).hover();
    await row(P.tree).getByTitle("Stop port").click();
    await row(P.tree).getByTitle("Confirm stop").click();
    await until("Stopped", async () => (await row(P.tree).innerText()).includes("Stopped"), 4000);
    assert.deepEqual(await app.heights(), before);
    await app.shot("stopped");
    assert.ok(!running(pid) && !kids.some(running), "every process has ended");
    const reuse = http.createServer().listen(P.tree, "127.0.0.1");
    await new Promise((done, fail) => reuse.once("listening", done).once("error", fail));
    reuse.close();
    assert.ok(await answers(P.shop), "other servers still run");
    await until("the row to leave", async () => (await row(P.tree).count()) === 0);
  });

  await check("details can stop a port too, and return to the list", async () => {
    await row(P.long).locator(".row-main").click();
    await ui.locator(".detail").getByRole("button", { name: "Stop", exact: true }).click();
    await wait(200);
    await app.shot("detail-asking");
    await ui.locator(".detail .sure").click();
    assert.equal(await ui.locator(".detail").count(), 0);
    await until("the server to stop", async () => !(await answers(P.long)));
  });

  await check("a server that PM2 starts again is reported", async () => {
    await row(P.kept).hover();
    await row(P.kept).getByTitle("Stop port").click();
    await row(P.kept).getByTitle("Confirm stop").click();
    await until("the note", async () => (await row(P.kept).innerText()).includes("PM2 restarted it"));
    await app.shot("respawn");
  });

  await check("a server the user starts again is not reported", async () => {
    await row(P.again).hover();
    await row(P.again).getByTitle("Stop port").click();
    await row(P.again).getByTitle("Confirm stop").click();
    await until("the server to stop", async () => !(await answers(P.again)));
    await wait(1800);
    servers.startForm(folders.again, P.again);
    await servers.listening(P.again);
    await until("the new row", async () => (await row(P.again).getAttribute("data-state")) === "idle");
    await wait(1500);
    assert.doesNotMatch(await row(P.again).innerText(), /restarted/);
  });

  await check("system processes have no stop button, and the core refuses them too", async () => {
    await ui.getByTitle("Settings").click();
    await ui.getByRole("switch").check();
    await app.shot("settings");
    await ui.getByRole("button", { name: "Done" }).click();
    await row(135).scrollIntoViewIfNeeded();
    await row(135).hover();
    assert.equal(await row(135).getByTitle("Stop port").count(), 0);
    const { port, pid, startedAt } = await app.entry(135);
    assert.deepEqual(await app.invoke("stop_port", { port, pid, startedAt }), { ok: "notAllowed" });
    assert.ok(running(pid) || (await app.entry(135)).pid === pid);
  });

  await check("a stale or made-up request stops nothing", async () => {
    const { port, pid, startedAt } = await app.entry(P.shop);
    assert.deepEqual(await app.invoke("stop_port", { port, pid, startedAt: startedAt - 1 }), { ok: "gone" });
    assert.deepEqual(await app.invoke("stop_port", { port: port + 1, pid, startedAt }), { ok: "gone" });
    assert.ok(await answers(P.shop));
  });

  await check("the window cannot call anything that was not declared", async () => {
    for (const [command, args] of [["plugin:opener|open_url", { url: "https://example.com" }], ["plugin:opener|open_path", { path: "C:\\" }], ["plugin:window|close", { label: "main" }]]) {
      assert.match((await app.invoke(command, args)).error ?? "allowed", /not allowed/, command);
    }
    assert.deepEqual(await app.invoke("open_port", { port: 1, pid: 1 }), { ok: false });
    const outside = await ui.evaluate(() => fetch("http://127.0.0.1:1/").then(() => "sent", (error) => error.message));
    assert.match(outside, /fetch/);
  });

  await check("theme and settings survive a restart", async () => {
    await ui.getByTitle("Settings").click();
    await ui.getByRole("button", { name: "Dark" }).click();
    await until("dark", () => ui.evaluate(() => getComputedStyle(document.body).backgroundColor === "rgb(30, 30, 30)"));
    await app.shot("settings-dark");
    await ui.keyboard.press("Escape");
    await until("the dialog to close", async () => (await ui.locator("dialog").count()) === 0);
    await app.shot("list-dark");
    assert.ok(await app.close(), "the app closes when asked");
    const saved = JSON.parse(readFileSync(path.join(app.data, "settings.json"), "utf8"));
    assert.deepEqual(saved.settings, { theme: "dark", showSystem: true });
    assert.ok(saved.window.width > 0);
    app = await launch();
    assert.equal(await app.ui.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(30, 30, 30)");
    assert.equal(await app.row(135).count(), 1);
    assert.deepEqual(await app.ui.evaluate(() => [innerWidth, innerHeight]), [340, 360]);
  });

  await check("a second start brings back the first window", async () => {
    const second = spawn(file, [], { stdio: "ignore", env: { ...process.env, PORTPANE_DATA_DIR: app.data, WEBVIEW2_USER_DATA_FOLDER: path.join(app.data, "web") } });
    await Promise.race([new Promise((done) => second.once("exit", done)), wait(8000).then(() => { second.kill(); throw new Error("two copies run"); })]);
    assert.ok(running(app.child.pid));
  });

  if (process.argv.includes("--browser")) await check("a page opens in the default browser", async () => {
    let agent;
    const page = http.createServer((q, r) => { agent ??= [q.headers["user-agent"], q.headers.host]; r.end("PortPane test page. You can close this tab."); });
    const port = await servers.freePort();
    await new Promise((done) => page.listen(port, "127.0.0.1", done));
    await until("the web check", async () => (await app.entry(port))?.web === "http");
    agent = undefined;
    const entry = await app.entry(port);
    assert.deepEqual(await app.invoke("open_port", { port, pid: entry.pid }), { ok: true });
    await until("the browser", () => /Mozilla/.test(agent?.[0] ?? ""), 15_000);
    assert.equal(agent[1], `localhost:${port}`);
    page.close();
  });

  await check("no errors in the window", async () => {
    // The refused calls above are errors on purpose.
    const real = app.problems.filter((text) => !/not allowed|Content Security Policy|ERR_|Failed to load/.test(text));
    assert.deepEqual(real, []);
  });
} finally {
  await app?.close().catch(() => {});
  await servers.stopAll([P.kept]).catch((error) => console.log("cleaning up:", error.message));
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
