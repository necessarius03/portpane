// A throwaway trial, not the app. It answers four questions and writes the
// evidence to a JSON file. Started by spike/run.mjs.
import { app, BrowserWindow, ipcMain, session, WebContentsView } from "electron";
import type { WebContents } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { listListeners, processCwd, projectOf } from "./scan.js";

type Server = { name: string; port: number; pid: number };
type Check = { name: string; pass: boolean; detail: unknown };

const option = (name: string) =>
  process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const servers: Server[] = JSON.parse(Buffer.from(option("servers") ?? "", "base64").toString() || "[]");
const outDir = option("out") ?? path.join(process.cwd(), "spike", "results");
const look = process.argv.includes("--look");

const checks: Check[] = [];
const check = (name: string, pass: boolean, detail: unknown) => checks.push({ name, pass, detail });
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(test: () => boolean | Promise<boolean>, ms = 8000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await test()) return true;
  return false;
}

const TOOLBAR = 48;
const uiPage = `data:text/html;charset=utf-8,${encodeURIComponent(
  `<!doctype html><title>PortPane trial</title><body style="margin:0;font:14px system-ui;padding:14px">PortPane trial. Ctrl+1 and Ctrl+2 switch tabs, F12 opens DevTools.</body>`,
)}`;

// Stands in for the real kill command: it records the call and kills nothing.
const killCalls: number[] = [];

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 760,
    // A covered window counts as hidden, which would change what the checks see.
    alwaysOnTop: !look,
    webPreferences: { preload: path.join(import.meta.dirname, "preload.cjs"), sandbox: true, contextIsolation: true },
  });
  ipcMain.handle("port:kill", (event, port: number) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
      throw new Error("Not allowed from a tab");
    }
    killCalls.push(port);
    return "accepted";
  });
  return win;
}

const tabSession = () => session.fromPartition("persist:tabs");
const permissionRequests: string[] = [];

function lockDownTabs() {
  tabSession().setPermissionRequestHandler((_wc, permission, decide) => {
    permissionRequests.push(permission);
    decide(false);
  });
  tabSession().setPermissionCheckHandler(() => false);
}

function createTab(win: BrowserWindow, extra: Electron.WebPreferences = {}) {
  const view = new WebContentsView({
    webPreferences: {
      session: tabSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      ...extra,
    },
  });
  win.contentView.addChildView(view);
  const [width = 0, height = 0] = win.getContentSize();
  view.setBounds({ x: 0, y: TOOLBAR, width, height: height - TOOLBAR });
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return view;
}

function wireKeys(target: WebContents, tabs: WebContentsView[], show: (index: number) => void) {
  target.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F12") {
      event.preventDefault();
      tabs.find((tab) => tab.webContents === target)?.webContents.openDevTools({ mode: "detach" });
    } else if (input.control && (input.key === "1" || input.key === "2")) {
      event.preventDefault();
      show(Number(input.key) - 1);
    }
  });
}

async function checkProjects() {
  const started = performance.now();
  const listeners = await listListeners();
  const scanMs = Math.round(performance.now() - started);
  for (const server of servers) {
    const seen = listeners.some((item) => item.port === server.port && item.pid === server.pid);
    const begin = performance.now();
    const cwd = await processCwd(server.pid);
    const cwdMs = Math.round((performance.now() - begin) * 10) / 10;
    const project = projectOf(cwd);
    check(`1. Project of port ${server.name}`, seen && project?.name === server.name, {
      expected: server.name, found: project?.name ?? null, portAndPidSeen: seen, cwd, scanMs, cwdMs,
    });
  }
}

async function checkTabs(tabs: WebContentsView[], show: (index: number) => void) {
  const [a, b] = tabs as [WebContentsView, WebContentsView];
  const read = (tab: WebContentsView) => tab.webContents.executeJavaScript(`document.querySelector("#note").value`);
  const loads = async (server: Server) => Number(await (await fetch(`http://127.0.0.1:${server.port}/loads`)).text());
  const before = await Promise.all(servers.map(loads));
  const type = async (tab: WebContentsView, text: string) => {
    tab.webContents.focus();
    await tab.webContents.executeJavaScript(`document.querySelector("#note").focus()`);
    for (const keyCode of text) tab.webContents.sendInputEvent({ type: "char", keyCode });
    await until(async () => (await read(tab)) === text);
  };
  show(0);
  await type(a, "note in tab one");
  show(1);
  await type(b, "note in tab two");
  for (let round = 0; round < 5; round++) { show(0); await wait(60); show(1); await wait(60); }
  show(0);
  const notes = [await read(a), await read(b)];
  const after = await Promise.all(servers.map(loads));
  check("2. Two tabs keep their form text", notes[0] === "note in tab one" && notes[1] === "note in tab two", notes);
  check("2. Switching tabs does not reload", before.join() === after.join(), { before, after });
  check("2. Only the chosen tab is visible", a.getVisible() && !b.getVisible(), [a.getVisible(), b.getVisible()]);
}

// Asks the DevTools window itself which page it is attached to.
const INSPECTED_URL = `import("devtools://devtools/bundled/core/sdk/sdk.js")
  .then((sdk) => sdk.TargetManager.TargetManager.instance().primaryPageTarget()?.inspectedURL() ?? "")`;

async function checkDevTools(tabs: WebContentsView[], show: (index: number) => void) {
  for (const [index, tab] of tabs.entries()) {
    show(index);
    const wc = tab.webContents;
    wc.focus();
    wc.sendInputEvent({ type: "keyDown", keyCode: "F12" });
    wc.sendInputEvent({ type: "keyUp", keyCode: "F12" });
    const opened = await until(() => wc.isDevToolsOpened() && !!wc.devToolsWebContents);
    const others = tabs.filter((other) => other !== tab).map((other) => other.webContents.isDevToolsOpened());
    const tools = wc.devToolsWebContents;
    let inspected = "";
    const linked = opened && !!tools && (await until(async () => {
      inspected = await tools.executeJavaScript(INSPECTED_URL).catch(() => "");
      return inspected === wc.getURL();
    }));
    check(`3. F12 opens DevTools of tab ${index + 1}`, opened && linked && !others.includes(true), {
      packaged: app.isPackaged, opened, inspected, otherTabsOpen: others,
    });
    if (tools) {
      await wait(1200);
      writeFileSync(path.join(outDir, `devtools-tab-${index + 1}.png`), (await tools.capturePage()).toPNG());
    }
    wc.closeDevTools();
    await until(() => !wc.isDevToolsOpened());
  }
}

async function checkIsolation(win: BrowserWindow, tabs: WebContentsView[], show: (index: number) => void) {
  const attempt = `window.portpane.killPort(1).then((v) => "resolved: " + v, (e) => "rejected: " + e.message)`;
  const fromUi: string = await win.webContents.executeJavaScript(attempt);
  check("4. The app's own window can call the command", fromUi === "resolved: accepted", fromUi);

  const wc = tabs[0]!.webContents;
  const reach = await wc.executeJavaScript(
    `({ bridge: typeof window.portpane, require: typeof require, process: typeof process, module: typeof module, electron: typeof electron })`,
  );
  check("4. A tab sees no app or Node functions", Object.values(reach).every((v) => v === "undefined"), reach);

  // Worst case: a tab somehow gets the app's bridge. The sender check must still refuse it.
  const callsBefore = killCalls.length;
  const hostile = createTab(win, { preload: path.join(import.meta.dirname, "preload.cjs") });
  await hostile.webContents.loadURL(`http://127.0.0.1:${servers[0]!.port}/`);
  const hasBridge = (await hostile.webContents.executeJavaScript(`typeof window.portpane`)) === "object";
  const fromTab: string = await hostile.webContents.executeJavaScript(attempt);
  check("4. The command refuses a tab that has the bridge",
    hasBridge && fromTab.startsWith("rejected") && killCalls.length === callsBefore, { hasBridge, fromTab });
  win.contentView.removeChildView(hostile);
  hostile.webContents.close();

  // Chromium holds some requests back while a page is hidden, so both states are tried.
  const ask = (target: WebContents) => target.executeJavaScript(
    `(async () => {
      const within = (job) => Promise.race([job, new Promise((done) => setTimeout(() => done("no answer"), 3000))]);
      return {
        page: document.visibilityState,
        notifications: await within(Notification.requestPermission()),
        camera: await within(navigator.mediaDevices.getUserMedia({ video: true }).then(() => "granted", (e) => e.name)),
        location: await within(new Promise((done) => navigator.geolocation.getCurrentPosition(() => done("granted"), (e) => done("code " + e.code)))),
      };
    })()`, true,
  );
  show(0);
  const visible = await ask(tabs[0]!.webContents);
  const hidden = await ask(tabs[1]!.webContents);
  check("4. A visible tab is refused camera, location and notifications",
    visible.page === "visible" && visible.notifications === "denied" && visible.camera === "NotAllowedError" && visible.location === "code 1", { visible, permissionRequests });
  check("4. A hidden tab is granted nothing", hidden.page === "hidden" && !Object.values(hidden).includes("granted"), hidden);
}

app.whenReady().then(async () => {
  mkdirSync(outDir, { recursive: true });
  const fail = setTimeout(() => finish(new Error("Timed out after 60 seconds")), 60_000);
  let finished = false;
  function finish(error?: unknown) {
    if (finished) return;
    finished = true;
    clearTimeout(fail);
    if (error) check("Trial finished without an error", false, String((error as Error)?.stack ?? error));
    const report = {
      packaged: app.isPackaged, platform: process.platform, arch: process.arch,
      electron: process.versions.electron, chromium: process.versions.chrome, checks,
    };
    writeFileSync(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
    app.exit(checks.every((item) => item.pass) ? 0 : 1);
  }
  try {
    lockDownTabs();
    const win = createWindow();
    await win.loadURL(uiPage);
    const tabs = servers.map(() => createTab(win));
    const show = (index: number) => {
      tabs.forEach((tab, i) => tab.setVisible(i === index));
      tabs[index]?.webContents.focus();
    };
    tabs.forEach((tab) => wireKeys(tab.webContents, tabs, show));
    await Promise.all(tabs.map((tab, i) => tab.webContents.loadURL(`http://127.0.0.1:${servers[i]!.port}/`)));
    show(0);
    if (look) { clearTimeout(fail); return; }
    await checkProjects();
    await checkTabs(tabs, show);
    await checkDevTools(tabs, show);
    await checkIsolation(win, tabs, show);
    finish();
  } catch (error) {
    if (look) throw error;
    finish(error);
  }
});
app.on("window-all-closed", () => app.quit());
