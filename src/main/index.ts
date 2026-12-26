import { app, BrowserWindow, ipcMain, Menu, nativeTheme, net, protocol, screen, session, shell } from "electron";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Controller } from "./controller.ts";
import { Store } from "./store.ts";
import { shortcutOf } from "./shortcuts.ts";

const UI = "app://portpane/";
const UI_FOLDER = path.join(import.meta.dirname, "..", "renderer");
const CONTENT_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true } }]);

function serveUi() {
  protocol.handle("app", async (request) => {
    const { pathname } = new URL(request.url);
    const file = path.join(UI_FOLDER, path.normalize(decodeURIComponent(pathname === "/" ? "/index.html" : pathname)));
    if (!file.startsWith(UI_FOLDER + path.sep)) return new Response(null, { status: 404 });
    const response = await net.fetch(pathToFileURL(file).href).catch(() => null);
    if (!response) return new Response(null, { status: 404 });
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", CONTENT_POLICY);
    return new Response(response.body, { status: response.status, headers });
  });
}

function buildMenu(controller: () => Controller | null) {
  // Windows and Linux need no menu bar. macOS needs one for copy and paste.
  if (process.platform !== "darwin") return Menu.setApplicationMenu(null);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      {
        label: "Xem",
        submenu: [
          { label: "Tải lại trang", accelerator: "Cmd+R", click: () => controller()?.shortcut("reload") },
          { label: "DevTools", accelerator: "Alt+Cmd+I", click: () => controller()?.shortcut("devtools") },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
}

function savedBounds(store: Store) {
  const saved = store.data.window;
  if (!saved || saved.width < 400 || saved.height < 300) return { width: 1280, height: 820 };
  // Forget the place when that screen is gone.
  const { workArea } = screen.getDisplayMatching(saved);
  const onScreen = saved.x < workArea.x + workArea.width - 80 && saved.x + saved.width > workArea.x + 80 &&
    saved.y >= workArea.y - 10 && saved.y < workArea.y + workArea.height - 80;
  return onScreen ? saved : { width: saved.width, height: saved.height };
}

let controller: Controller | null = null;
let window: BrowserWindow | null = null;

async function openWindow() {
  const store = new Store(app.getPath("userData"));
  nativeTheme.themeSource = store.data.settings.theme;
  const created = new BrowserWindow({
    ...savedBounds(store),
    minWidth: 860,
    minHeight: 560,
    title: "PortPane",
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e1e1e" : "#ffffff",
    webPreferences: {
      preload: path.join(import.meta.dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  window = created;
  const contents = created.webContents;
  // The app's own window shows the app and nothing else.
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("before-input-event", (event, input) => {
    const shortcut = shortcutOf(input);
    if (!shortcut) return;
    event.preventDefault();
    controller?.shortcut(shortcut);
  });
  created.once("ready-to-show", () => created.show());
  created.on("close", () => {
    store.data.window = created.getNormalBounds();
    controller?.close();
    controller = null;
  });
  created.on("closed", () => (window = null));

  const active = new Controller(created, store);
  controller = active;
  await contents.loadURL(UI);
}

function answerWindow() {
  const commands = ["getState", ...COMMANDS];
  for (const name of commands) {
    ipcMain.handle(name, (event, ...args) => {
      // Tabs have no bridge, but if one ever got it, it must still be refused.
      if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
        throw new Error("Only the PortPane window may do this");
      }
      if (!controller) return undefined;
      if (name === "getState") return controller.state;
      const run = controller.commands[name as keyof Controller["commands"]] as (...values: unknown[]) => unknown;
      return run(...args);
    });
  }
}

const COMMANDS: (keyof Controller["commands"])[] = [
  "select", "closeTab", "back", "forward", "reload", "navigate", "openExternal", "toggleDevTools", "setViewport",
  "setStage", "freeze", "hideStage", "stopPort", "dismissRespawn", "trustCertificate", "revokeCertificate",
  "updateSettings", "clearBrowsingData", "relaunchAsAdmin",
];

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("activate", () => {
    if (!window) void openWindow();
  });
  void app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    serveUi();
    buildMenu(() => controller);
    answerWindow();
    await openWindow();
  });
}
