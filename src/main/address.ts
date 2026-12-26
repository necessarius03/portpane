// Rules about web addresses, kept free of Electron so they are easy to test.
import type { PortEntry } from "../shared/types.ts";

export const isLocalHost = (host: string): boolean =>
  /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\]|0\.0\.0\.0)$/i.test(host);

export const isWebUrl = (url: string): boolean => /^https?:\/\//i.test(url) && URL.canParse(url);

/** Google refuses to sign people in inside an app, so the browser takes over. */
export function needsBrowser(url: string): boolean {
  return URL.canParse(url) && new URL(url).hostname === "accounts.google.com";
}

export const homeUrl = (entry: PortEntry): string => `${entry.web ?? "http"}://${entry.urlHost}:${entry.port}/`;

/** Turns what someone typed into a full URL: "/cart", "localhost:3000/cart", "3000". */
export function parseAddress(text: string, base: string): string | null {
  const typed = text.trim();
  if (!typed) return null;
  if (/^\d{1,5}$/.test(typed)) return parseAddress(`localhost:${typed}`, base);
  if (typed.startsWith("/")) return new URL(typed, base).href;
  let candidate = typed;
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(typed)) {
    const host = /^(\[[^\]]+\]|[^/:?#]+)/.exec(typed)?.[1] ?? "";
    // The same server keeps its protocol; anything else local starts with http.
    const sameServer = typed.split(/[/?#]/)[0] === new URL(base).host;
    candidate = `${sameServer ? new URL(base).protocol : isLocalHost(host) ? "http:" : "https:"}//${typed}`;
  }
  return isWebUrl(candidate) ? new URL(candidate).href : null;
}

/** The port when the address points at this machine, otherwise null. */
export function localPort(url: string): number | null {
  if (!URL.canParse(url)) return null;
  const { hostname, port, protocol } = new URL(url);
  return isLocalHost(hostname) ? Number(port || (protocol === "https:" ? 443 : 80)) : null;
}
