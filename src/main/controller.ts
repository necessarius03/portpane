// Holds the app's state and carries out what the window asks for.
import { app, nativeTheme, shell, type BrowserWindow } from "electron";
import type { Api, AppState, Rect, Respawn, StopResult, ViewportWidth } from "../shared/types.ts";
import { isWebUrl, localPort, parseAddress } from "./address.ts";
import { isElevated } from "./scan/windows.ts";
import { exec } from "./scan/exec.ts";
import { Scanner } from "./scan/scanner.ts";
import { stopPort, watchRespawn } from "./stop-port.ts";
import { cleanSettings, isPort, type Store } from "./store.ts";
import type { Shortcut } from "./shortcuts.ts";
import { Tabs } from "./tabs.ts";

type Commands = Omit<Api, "getState" | "onState" | "onFocusAddress">;

export class Controller {
  readonly #window: BrowserWindow;
  readonly #store: Store;
  readonly #tabs: Tabs;
  readonly #scanner: Scanner;
  readonly #elevated = process.platform === "win32" ? isElevated() : process.getuid?.() === 0;
  #selected: AppState["selected"] = null;
  /** A port picked before we knew whether it serves pages. */
  #awaitingWeb: number | null = null;
  #respawn: Respawn | null = null;
  #sending = false;

  constructor(window: BrowserWindow, store: Store) {
    this.#window = window;
    this.#store = store;
    nativeTheme.themeSource = store.data.settings.theme;
    this.#tabs = new Tabs(window, store, () => this.#changed(), (shortcut) => this.shortcut(shortcut));
    this.#scanner = new Scanner(() => this.#scanned());
    if (store.data.settings.restoreTabs) {
      this.#tabs.restore(store.data.tabs);
      const port = store.data.selectedPort;
      if (port !== null && this.#tabs.has(port)) {
        this.#selected = { port, pid: 0 };
        this.#tabs.show(port);
      }
    }
    this.#scanner.start();
  }

  get state(): AppState {
    return {
      platform: process.platform as AppState["platform"],
      elevated: this.#elevated,
      scanned: this.#scanner.scanned,
      ports: this.#scanner.ports,
      tabs: this.#tabs.list,
      selected: this.#selected,
      viewport: this.#tabs.viewport,
      settings: this.#store.data.settings,
      trusted: Object.keys(this.#store.data.trusted),
      respawn: this.#respawn,
    };
  }

  shortcut(shortcut: Shortcut) {
    if (shortcut === "devtools") this.#tabs.toggleDevTools();
    if (shortcut === "reload") this.#tabs.reload();
    if (shortcut === "address") {
      this.#window.webContents.focus();
      this.#window.webContents.send("focus-address");
    }
  }

  close() {
    this.#scanner.stop();
    this.#remember();
    this.#store.flush();
    this.#tabs.destroy();
  }

  /** Everything the window may ask for. Arguments are checked: they come from a web page process. */
  readonly commands: Commands = {
    select: async (port, pid) => {
      if (isPort(port) && Number.isInteger(pid)) this.#select(port, pid);
    },
    closeTab: async (port) => {
      const neighbour = this.#tabs.close(port);
      if (this.#selected?.port === port) {
        if (neighbour === null) this.#showNothing();
        else this.#select(neighbour);
      }
      this.#changed();
    },
    back: async () => this.#tabs.back(),
    forward: async () => this.#tabs.forward(),
    reload: async () => this.#tabs.reload(),
    navigate: async (address) => {
      const base = this.#tabs.currentUrl;
      const url = typeof address === "string" && base ? parseAddress(address, base) : null;
      if (!url) return false;
      const port = localPort(url);
      const entry = port !== null && port !== this.#selected?.port ? this.#scanner.find(port) : undefined;
      // Every port has its own tab, so an address on another port opens that one.
      if (entry?.web) {
        this.#selected = { port: entry.port, pid: entry.pid };
        this.#tabs.show(entry.port, entry, url);
      } else {
        this.#tabs.navigate(url);
      }
      return true;
    },
    openExternal: async () => {
      const url = this.#tabs.currentUrl;
      if (url && isWebUrl(url)) await shell.openExternal(url);
    },
    toggleDevTools: async () => this.#tabs.toggleDevTools(),
    setViewport: async (width) => {
      if (["mobile", "tablet", "desktop"].includes(width)) this.#tabs.setViewport(width as ViewportWidth);
    },
    setStage: async (rect) => {
      const numbers = [rect?.x, rect?.y, rect?.width, rect?.height].map(Math.round);
      if (numbers.every(Number.isFinite)) {
        const [x, y, width, height] = numbers as [number, number, number, number];
        this.#tabs.setStage({ x, y, width, height } satisfies Rect);
      }
    },
    freeze: async () => this.#tabs.snapshot(),
    hideStage: async (hidden) => this.#tabs.setHidden(hidden === true),
    stopPort: async (port, pid) => this.#stop(port, pid),
    dismissRespawn: async () => {
      this.#respawn = null;
      this.#changed();
    },
    trustCertificate: async () => this.#tabs.trust(),
    revokeCertificate: async (host) => {
      if (typeof host === "string") await this.#tabs.revoke(host);
    },
    updateSettings: async (change) => {
      const settings = cleanSettings({ ...change }, this.#store.data.settings);
      this.#store.data.settings = settings;
      nativeTheme.themeSource = settings.theme;
      this.#changed();
    },
    clearBrowsingData: async () => this.#tabs.clearData(),
    relaunchAsAdmin: async () => this.#relaunchAsAdmin(),
  };

  #select(port: number, pid?: number) {
    const entry = this.#scanner.find(port, pid) ?? this.#scanner.find(port);
    this.#selected = { port, pid: entry?.pid ?? 0 };
    this.#awaitingWeb = null;
    if (this.#tabs.has(port) || entry?.web) {
      this.#tabs.show(port, entry);
    } else {
      this.#tabs.show(null);
      if (entry && entry.kind !== "database" && entry.kind !== "system") this.#awaitingWeb = port;
    }
    this.#changed();
  }

  #showNothing() {
    this.#selected = null;
    this.#awaitingWeb = null;
    this.#tabs.show(null);
  }

  #scanned() {
    const { port } = this.#selected ?? {};
    if (port !== undefined) {
      const entry = this.#scanner.find(port, this.#selected?.pid) ?? this.#scanner.find(port);
      if (entry) this.#selected = { port, pid: entry.pid };
      if (this.#awaitingWeb === port && entry?.web) this.#select(port, entry.pid);
    }
    this.#tabs.update((wanted) => this.#scanner.find(wanted));
    this.#changed();
  }

  async #stop(port: number, pid: number): Promise<StopResult> {
    const entry = this.#scanner.find(port, pid);
    if (!entry) return "gone";
    const result = await stopPort(entry);
    if (result === "stopped") {
      this.#respawn = null;
      // Report back at once; a program that restarts the server shows up a little later.
      void watchRespawn(entry).then(async (respawn) => {
        if (!respawn) return;
        this.#respawn = respawn;
        await this.#scanner.scan();
        this.#changed();
      });
    }
    await this.#scanner.scan();
    return result;
  }

  async #relaunchAsAdmin(): Promise<boolean> {
    if (process.platform !== "win32") return false;
    this.#remember();
    this.#store.flush();
    const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
    const args = app.isPackaged ? [] : [app.getAppPath()];
    const list = args.length ? ` -ArgumentList ${args.map((arg) => quote(`"${arg}"`)).join(",")}` : "";
    // The new copy must be allowed to start while this one is still closing.
    app.releaseSingleInstanceLock();
    const script = `try { Start-Process -FilePath ${quote(process.execPath)}${list} -Verb RunAs -ErrorAction Stop; 'started' } catch { 'declined' }`;
    const answer = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", script], 120_000).catch(() => "");
    if (!answer.includes("started")) {
      app.requestSingleInstanceLock();
      return false;
    }
    app.quit();
    return true;
  }

  #remember() {
    this.#store.data.tabs = this.#tabs.saved;
    this.#store.data.selectedPort = this.#selected?.port ?? null;
  }

  /** Sends the new state once per turn, however many things changed. */
  #changed() {
    if (this.#sending) return;
    this.#sending = true;
    setImmediate(() => {
      this.#sending = false;
      if (this.#window.isDestroyed()) return;
      this.#remember();
      this.#store.save();
      this.#window.webContents.send("state", this.state);
    });
  }
}
