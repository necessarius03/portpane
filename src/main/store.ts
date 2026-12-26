// Remembers settings and open tabs in one JSON file on this machine.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Rect, Settings } from "../shared/types.ts";

export type SavedTab = { port: number; name: string; url: string };
export type Saved = {
  settings: Settings;
  /** Host and port of pages the user allowed, with the exact certificate. */
  trusted: Record<string, string>;
  tabs: SavedTab[];
  selectedPort: number | null;
  window: Rect | null;
};

export const defaults = (): Saved => ({
  settings: { theme: "system", restoreTabs: true, showSystem: false },
  trusted: {},
  tabs: [],
  selectedPort: null,
  window: null,
});

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Keeps every readable part and falls back to defaults for the rest. */
export function parseSaved(text: string): Saved {
  const result = defaults();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return result;
  }
  if (!isObject(data)) return result;
  if (isObject(data.settings)) result.settings = cleanSettings(data.settings, result.settings);
  if (isObject(data.trusted)) {
    result.trusted = Object.fromEntries(
      Object.entries(data.trusted).filter((pair): pair is [string, string] => typeof pair[1] === "string"),
    );
  }
  if (Array.isArray(data.tabs)) {
    result.tabs = data.tabs.filter(
      (tab): tab is SavedTab =>
        isObject(tab) && isPort(tab.port) && typeof tab.name === "string" && typeof tab.url === "string" && /^https?:\/\//.test(tab.url),
    ).map(({ port, name, url }) => ({ port, name, url }));
  }
  if (isPort(data.selectedPort)) result.selectedPort = data.selectedPort;
  const rect = data.window;
  if (isObject(rect) && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) result.window = rect as Rect;
  return result;
}

export const isPort = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) > 0 && (value as number) < 65536;

export function cleanSettings(change: Record<string, unknown>, current: Settings): Settings {
  const { theme, restoreTabs, showSystem } = change;
  return {
    theme: theme === "light" || theme === "dark" || theme === "system" ? theme : current.theme,
    restoreTabs: typeof restoreTabs === "boolean" ? restoreTabs : current.restoreTabs,
    showSystem: typeof showSystem === "boolean" ? showSystem : current.showSystem,
  };
}

export class Store {
  data: Saved;
  readonly #file: string;
  #timer: NodeJS.Timeout | undefined;
  #written = "";

  constructor(folder: string) {
    this.#file = path.join(folder, "portpane.json");
    let text = "";
    try {
      text = readFileSync(this.#file, "utf8");
    } catch {
      // First run.
    }
    this.data = parseSaved(text);
  }

  save() {
    // Not restarted by later calls, so frequent changes cannot postpone it for ever.
    this.#timer ??= setTimeout(() => this.flush(), 300);
  }

  /** Does nothing when nothing changed. Writes to a second file first, so a crash never leaves half a file. */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const text = JSON.stringify(this.data, null, 2);
    if (text === this.#written) return;
    try {
      mkdirSync(path.dirname(this.#file), { recursive: true });
      writeFileSync(`${this.#file}.new`, text);
      renameSync(`${this.#file}.new`, this.#file);
      this.#written = text;
    } catch (error) {
      console.error("Could not save settings:", error);
    }
  }
}
