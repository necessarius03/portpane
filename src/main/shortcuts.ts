// Keys that work everywhere in the window, also while a web page has focus.
type Input = Pick<Electron.Input, "type" | "key" | "code" | "control" | "meta" | "alt" | "shift">;

export type Shortcut = "devtools" | "reload" | "address";

export function shortcutOf(input: Input, platform: NodeJS.Platform = process.platform): Shortcut | null {
  if (input.type !== "keyDown") return null;
  const command = platform === "darwin" ? input.meta : input.control;
  const key = input.key.toLowerCase();
  if (key === "f12" || (platform === "darwin" && input.meta && input.alt && input.code === "KeyI")) return "devtools";
  if (key === "f5" || (command && !input.shift && !input.alt && key === "r")) return "reload";
  if (command && !input.shift && !input.alt && key === "l") return "address";
  return null;
}
