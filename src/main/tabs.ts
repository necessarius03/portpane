// The web pages. Each tab is its own sandboxed web view, created on first use.
import { app, session, shell, WebContentsView, type BrowserWindow, type Session, type WebContents } from "electron";
import type { PortEntry, Rect, Snapshot, TabInfo, TabStatus, ViewportWidth } from "../shared/types.ts";
import { placeViews } from "../shared/layout.ts";
import { homeUrl, isWebUrl, localPort, needsBrowser } from "./address.ts";
import { shortcutOf, type Shortcut } from "./shortcuts.ts";
import type { SavedTab, Store } from "./store.ts";

const ABORTED = -3;

type Tab = {
  port: number;
  name: string;
  url: string;
  status: TabStatus;
  error: string | null;
  /** The process that served the page, to notice a restart. */
  pid: number | null;
  view: WebContentsView | null;
  devTools: WebContentsView | null;
  /** The certificate waiting for the user's decision. */
  offered: { host: string; fingerprint: string } | null;
};

export class Tabs {
  readonly #window: BrowserWindow;
  readonly #store: Store;
  readonly #onChange: () => void;
  readonly #onShortcut: (shortcut: Shortcut) => void;
  readonly #session: Session;
  #tabs: Tab[] = [];
  #active: number | null = null;
  #stage: Rect = { x: 0, y: 0, width: 0, height: 0 };
  #hidden = false;
  viewport: ViewportWidth = "desktop";

  constructor(window: BrowserWindow, store: Store, onChange: () => void, onShortcut: (shortcut: Shortcut) => void) {
    this.#window = window;
    this.#store = store;
    this.#onChange = onChange;
    this.#onShortcut = onShortcut;
    this.#session = session.fromPartition("persist:tabs");
    // Electron grants every request unless told otherwise.
    this.#session.setPermissionRequestHandler((_contents, _permission, decide) => decide(false));
    this.#session.setPermissionCheckHandler(() => false);
    this.#session.setDevicePermissionHandler(() => false);
    app.on("certificate-error", this.#onCertificateError);
  }

  readonly #onCertificateError = (
    event: Electron.Event, contents: WebContents, url: string, _error: string,
    certificate: Electron.Certificate, decide: (trusted: boolean) => void, isMainFrame: boolean,
  ) => {
    const host = new URL(url).host;
    if (this.#store.data.trusted[host] === certificate.fingerprint) {
      event.preventDefault();
      decide(true);
      return;
    }
    decide(false);
    const tab = this.#tabs.find((item) => item.view?.webContents === contents);
    if (tab && isMainFrame) {
      tab.offered = { host, fingerprint: certificate.fingerprint };
      this.#set(tab, "certificate");
    }
  };

  get list(): TabInfo[] {
    return this.#tabs.map(({ port, name, url, status, error, view, devTools }) => ({
      port, name, url, status, error,
      canGoBack: view?.webContents.navigationHistory.canGoBack() ?? false,
      canGoForward: view?.webContents.navigationHistory.canGoForward() ?? false,
      devTools: !!devTools,
    }));
  }

  get saved(): SavedTab[] {
    return this.#tabs.map(({ port, name, url }) => ({ port, name, url }));
  }

  has = (port: number) => this.#tabs.some((tab) => tab.port === port);

  restore(tabs: SavedTab[]) {
    this.#tabs = tabs.map((tab) => ({ ...tab, ...blank(), status: "waiting" }));
  }

  /** Shows the tab of a port, opening it first when needed. Null shows none. */
  show(port: number | null, entry?: PortEntry, url?: string) {
    this.#active = port;
    if (port !== null && !this.has(port) && entry) {
      this.#tabs.push({ port, name: entry.name, url: url ?? homeUrl(entry), ...blank(), status: "loading" });
    }
    const tab = this.#current;
    if (tab && entry?.web && (!tab.view || url)) this.#load(tab, entry, url ?? tab.url);
    this.#layout();
    if (tab?.status === "ready") tab.view?.webContents.focus();
    this.#onChange();
  }

  /** Closes a tab and returns the port of the neighbour to show instead. */
  close(port: number): number | null {
    const index = this.#tabs.findIndex((tab) => tab.port === port);
    const [tab] = index < 0 ? [] : this.#tabs.splice(index, 1);
    if (tab) this.#destroy(tab);
    return (this.#tabs[index] ?? this.#tabs[index - 1])?.port ?? null;
  }

  /** Reacts to a new scan: waits for servers that stopped, reloads the ones that are back. */
  update(find: (port: number) => PortEntry | undefined) {
    for (const tab of this.#tabs) {
      const entry = find(tab.port);
      if (entry?.name) tab.name = entry.name;
      if (!entry) {
        if (tab.status !== "waiting") this.#set(tab, "waiting");
      } else if (entry.web && tab.view && (tab.status === "waiting" || (tab.pid !== null && tab.pid !== entry.pid))) {
        this.#load(tab, entry, tab.url);
      } else if (entry.web && tab.status === "waiting" && tab.port === this.#active) {
        this.#load(tab, entry, tab.url);
      }
    }
  }

  back = () => this.#current?.view?.webContents.navigationHistory.goBack();
  forward = () => this.#current?.view?.webContents.navigationHistory.goForward();

  reload() {
    const tab = this.#current;
    if (!tab?.view || tab.status === "waiting") return;
    if (tab.status === "ready") tab.view.webContents.reload();
    else void this.#open(tab, tab.url);
  }

  navigate(url: string) {
    if (this.#current?.view) void this.#open(this.#current, url);
  }

  get currentUrl(): string | null {
    return this.#current?.url ?? null;
  }

  trust() {
    const tab = this.#current;
    if (!tab?.offered) return;
    this.#store.data.trusted[tab.offered.host] = tab.offered.fingerprint;
    this.#store.save();
    tab.offered = null;
    void this.#open(tab, tab.url);
  }

  async revoke(host: string) {
    delete this.#store.data.trusted[host];
    this.#store.save();
    // Open connections and cached decisions would keep the page working.
    await this.#session.closeAllConnections();
    for (const tab of this.#tabs) {
      if (tab.view && URL.canParse(tab.url) && new URL(tab.url).host === host) void this.#open(tab, tab.url);
    }
    this.#onChange();
  }

  async clearData() {
    await this.#session.clearStorageData();
    await this.#session.clearCache();
    for (const tab of this.#tabs) if (tab.status === "ready") tab.view?.webContents.reload();
  }

  toggleDevTools() {
    const tab = this.#current;
    if (!tab?.view) return;
    if (tab.devTools) {
      this.#closeDevTools(tab);
    } else if (tab.status === "ready" || tab.status === "loading") {
      const tools = new WebContentsView();
      tab.devTools = tools;
      this.#window.contentView.addChildView(tools);
      this.#listenForKeys(tools.webContents);
      tab.view.webContents.setDevToolsWebContents(tools.webContents);
      tab.view.webContents.openDevTools({ mode: "detach" });
    }
    this.#layout();
    this.#onChange();
  }

  setViewport(width: ViewportWidth) {
    this.viewport = width;
    this.#layout();
    this.#onChange();
  }

  setStage(rect: Rect) {
    this.#stage = rect;
    this.#layout();
  }

  setHidden(hidden: boolean) {
    this.#hidden = hidden;
    this.#layout();
  }

  /** Web views always sit above the app's own window, so dialogs need a still picture behind them. */
  async snapshot(): Promise<Snapshot> {
    const tab = this.#current;
    const picture = async (view: WebContentsView | null | undefined) => {
      if (!view?.getVisible()) return null;
      const image = await view.webContents.capturePage().catch(() => null);
      return image && !image.isEmpty() ? image.toDataURL() : null;
    };
    const [page, devTools] = await Promise.all([picture(tab?.view), picture(tab?.devTools)]);
    return { page, devTools };
  }

  destroy() {
    app.off("certificate-error", this.#onCertificateError);
    for (const tab of this.#tabs) this.#destroy(tab);
    this.#tabs = [];
  }

  get #current(): Tab | undefined {
    return this.#tabs.find((tab) => tab.port === this.#active);
  }

  #set(tab: Tab, status: TabStatus, error: string | null = null) {
    tab.status = status;
    tab.error = error;
    if (status !== "ready" && status !== "loading") this.#closeDevTools(tab);
    this.#layout();
    this.#onChange();
  }

  #load(tab: Tab, entry: PortEntry, url: string) {
    tab.pid = entry.pid;
    // A restarted server may have moved between http and https.
    const target = new URL(url);
    if (localPort(url) === tab.port && entry.web) target.protocol = `${entry.web}:`;
    tab.view ??= this.#createView(tab);
    void this.#open(tab, target.href);
  }

  async #open(tab: Tab, url: string) {
    tab.url = url;
    this.#set(tab, "loading");
    // Failures arrive through did-fail-load, which knows more.
    await tab.view?.webContents.loadURL(url).catch(() => {});
  }

  #createView(tab: Tab): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        session: this.#session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
      },
    });
    view.setBackgroundColor("#ffffff");
    view.setVisible(false);
    this.#window.contentView.addChildView(view);
    const contents = view.webContents;
    this.#listenForKeys(contents);

    const leaveForBrowser = (event: { preventDefault(): void }, url: string) => {
      if (needsBrowser(url)) {
        event.preventDefault();
        void shell.openExternal(url);
      } else if (!isWebUrl(url)) {
        event.preventDefault();
      }
    };
    contents.on("will-navigate", (details) => leaveForBrowser(details, details.url));
    contents.on("will-redirect", (details) => {
      if (details.isMainFrame) leaveForBrowser(details, details.url);
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (isWebUrl(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    contents.on("will-prevent-unload", (event) => event.preventDefault());

    const moved = (url: string) => {
      if (isWebUrl(url)) tab.url = url;
      this.#onChange();
    };
    contents.on("did-navigate", (_event, url) => moved(url));
    contents.on("did-navigate-in-page", (_event, url, isMainFrame) => isMainFrame && moved(url));
    contents.on("dom-ready", () => {
      if (tab.status === "loading") this.#set(tab, "ready");
    });
    contents.on("did-fail-load", (_event, code, description, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === ABORTED || tab.status === "certificate") return;
      // Refused or reset by our own server: it is gone, and the next scan brings
      // the page back. An outside address that fails is an ordinary error.
      const gone = code <= -100 && code >= -109 && localPort(failedUrl) === tab.port;
      this.#set(tab, gone ? "waiting" : "error", gone ? null : description);
    });
    contents.on("render-process-gone", (_event, details) => {
      if (details.reason !== "clean-exit") this.#set(tab, "error", details.reason);
    });
    contents.on("devtools-closed", () => this.#closeDevTools(tab));
    return view;
  }

  #listenForKeys(contents: WebContents) {
    contents.on("before-input-event", (event, input) => {
      const shortcut = shortcutOf(input);
      if (!shortcut) return;
      event.preventDefault();
      this.#onShortcut(shortcut);
    });
  }

  #closeDevTools(tab: Tab) {
    const tools = tab.devTools;
    if (!tools) return;
    tab.devTools = null;
    if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.webContents.closeDevTools();
    if (!this.#window.isDestroyed()) this.#window.contentView.removeChildView(tools);
    if (!tools.webContents.isDestroyed()) tools.webContents.close();
    this.#layout();
    this.#onChange();
  }

  #destroy(tab: Tab) {
    this.#closeDevTools(tab);
    const view = tab.view;
    tab.view = null;
    if (!view) return;
    if (!this.#window.isDestroyed()) this.#window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  #layout() {
    if (this.#window.isDestroyed()) return;
    for (const tab of this.#tabs) {
      const visible = tab.port === this.#active && !this.#hidden && this.#stage.width > 0 &&
        (tab.status === "ready" || tab.status === "loading");
      if (visible) {
        const { page, devTools } = placeViews(this.#stage, this.viewport, !!tab.devTools);
        tab.view?.setBounds(page);
        tab.view?.setBorderRadius(this.viewport === "desktop" ? 0 : 12);
        if (devTools) tab.devTools?.setBounds(devTools);
      }
      tab.view?.setVisible(visible);
      tab.devTools?.setVisible(visible);
    }
  }
}

const blank = () => ({ error: null, pid: null, view: null, devTools: null, offered: null });
