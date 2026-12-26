// The contract between the main process and the app window.

export type PortKind = "dev" | "database" | "system" | "other";

export type PortEntry = {
  port: number;
  /** 0 when the system does not tell us who owns the port. */
  pid: number;
  /** Project, service or process name, in that order of preference. */
  name: string;
  processName: string;
  /** True when the port belongs to a project folder on this machine. */
  isProject: boolean;
  /** Working folder of the project, or null when it cannot be read. */
  folder: string | null;
  /** Milliseconds since 1970, or null when unknown. */
  startedAt: number | null;
  /** Processes that would stop together with this one. */
  childCount: number;
  /** True when other machines on the network can connect. */
  lan: boolean;
  kind: PortKind;
  web: "http" | "https" | null;
  /** Host name to open the page with. */
  urlHost: string;
  /** Set when the real server runs inside Docker or WSL. */
  host: "docker" | "wsl" | null;
};

export type TabStatus =
  | "loading"
  | "ready"
  /** Nothing listens on the port; the tab reloads when something does. */
  | "waiting"
  /** The certificate is not trusted and the user has not decided yet. */
  | "certificate"
  | "error";

export type TabInfo = {
  port: number;
  name: string;
  url: string;
  status: TabStatus;
  error: string | null;
  canGoBack: boolean;
  canGoForward: boolean;
  devTools: boolean;
};

export type ViewportWidth = "mobile" | "tablet" | "desktop";
export type Theme = "light" | "dark" | "system";

export type Settings = {
  theme: Theme;
  restoreTabs: boolean;
  showSystem: boolean;
};

/** A port that was taken again right after the user stopped it. */
export type Respawn = {
  port: number;
  name: string;
  pid: number;
  by: string;
  /** True for programs whose job is restarting others, such as PM2. */
  keeper: boolean;
};

export type AppState = {
  platform: "win32" | "darwin" | "linux";
  elevated: boolean;
  /** False until the first scan has finished. */
  scanned: boolean;
  ports: PortEntry[];
  tabs: TabInfo[];
  selected: { port: number; pid: number } | null;
  viewport: ViewportWidth;
  settings: Settings;
  trusted: string[];
  respawn: Respawn | null;
};

export type StopResult =
  | "stopped"
  | "respawned"
  /** The process ended or changed before we got to it. */
  | "gone"
  | "needs-admin"
  | "not-allowed"
  | "failed";

export type Rect = { x: number; y: number; width: number; height: number };

/** Still pictures shown while a dialog covers the live page. */
export type Snapshot = { page: string | null; devTools: string | null };

export type Api = {
  getState(): Promise<AppState>;
  onState(listener: (state: AppState) => void): () => void;
  /** The address shortcut was pressed, possibly inside a page. */
  onFocusAddress(listener: () => void): () => void;
  select(port: number, pid: number): Promise<void>;
  closeTab(port: number): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  /** Returns false when the address is not one the app can open. */
  navigate(address: string): Promise<boolean>;
  openExternal(): Promise<void>;
  toggleDevTools(): Promise<void>;
  setViewport(width: ViewportWidth): Promise<void>;
  setStage(rect: Rect): Promise<void>;
  freeze(): Promise<Snapshot>;
  hideStage(hidden: boolean): Promise<void>;
  stopPort(port: number, pid: number): Promise<StopResult>;
  dismissRespawn(): Promise<void>;
  trustCertificate(): Promise<void>;
  revokeCertificate(host: string): Promise<void>;
  updateSettings(change: Partial<Settings>): Promise<void>;
  clearBrowsingData(): Promise<void>;
  /** Returns false when the user declined. */
  relaunchAsAdmin(): Promise<boolean>;
};
