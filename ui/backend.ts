// The only way to the Rust side. Names and types mirror src-tauri/src.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type Kind = "project" | "database" | "other" | "system";
export type StopKind = "yes" | "needsAdmin" | "docker" | "wsl" | "system" | "ended";
export type Outcome = "stopped" | "gone" | "needsAdmin" | "notAllowed" | "failed";
export type Settings = { theme: "light" | "dark" | "system"; showSystem: boolean };

export type Port = {
  port: number;
  /** 0 when the system does not tell us who owns the port. */
  pid: number;
  name: string;
  process: string;
  kind: Kind;
  stop: StopKind;
  web: "http" | "https" | null;
  folder: string | null;
  command: string;
  startedAt: number | null;
  children: number;
  openToLan: boolean;
  lanAddress: string | null;
};

export type State = {
  platform: string;
  elevated: boolean;
  /** False until the first scan has finished. */
  scanned: boolean;
  /** Every port, system ones too: the window decides what to show. */
  ports: Port[];
  settings: Settings;
  /** A port that was taken again right after it was stopped. */
  respawn: { port: number; pid: number; by: string } | null;
};

export const getState = () => invoke<State>("get_state");
export const onState = (listener: (state: State) => void) => listen<State>("state", (event) => listener(event.payload));
export const showWindow = () => invoke<void>("show_window");
export const stopPort = ({ port, pid, startedAt }: Port) => invoke<Outcome>("stop_port", { port, pid, startedAt });
export const openPort = ({ port, pid }: Port) => invoke<boolean>("open_port", { port, pid });
export const updateSettings = (settings: Settings) => invoke<void>("update_settings", { settings });
/** False when the user declined. */
export const relaunchAsAdmin = () => invoke<boolean>("relaunch_as_admin");
