// Small pieces of wording shared by several parts of the window.
import type { PortEntry } from "../shared/types.ts";

export function uptime(startedAt: number | null, now = Date.now()): string {
  if (startedAt === null) return "";
  const minutes = Math.floor((now - startedAt) / 60_000);
  if (minutes < 1) return "vừa xong";
  if (minutes < 60) return `${minutes} phút`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} giờ`;
  return `${Math.floor(minutes / (24 * 60))} ngày`;
}

export const processLine = (entry: PortEntry): string =>
  entry.pid > 0 ? `${entry.processName}, PID ${entry.pid}` : "Không rõ process";

export const displayName = (entry: PortEntry): string => entry.name || "Không rõ";

/** Shortens the home folder to "~", as terminals do. */
export const shortFolder = (folder: string): string =>
  folder.replace(/^([A-Z]:\\Users\\[^\\]+|\/Users\/[^/]+|\/home\/[^/]+)/i, "~");

export const shortUrl = (url: string): string => url.replace(/^http:\/\//, "").replace(/^([^/]+)\/$/, "$1");
