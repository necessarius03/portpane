// Does a port answer like a web server, and over which protocol?
import http from "node:http";
import https from "node:https";

type Answer = { status: number } | null;

function ask(protocol: "http" | "https", host: string, port: number, timeout: number): Promise<Answer> {
  return new Promise((resolve) => {
    const options = { host, port, path: "/", timeout, agent: false, headers: { accept: "text/html,*/*" } };
    const done = (response: http.IncomingMessage) => {
      resolve({ status: response.statusCode ?? 0 });
      response.destroy();
    };
    // Only finds out whether TLS answers. Nothing is read or trusted here; the
    // page itself is loaded later with normal certificate checks.
    const request = protocol === "http"
      ? http.get(options, done)
      : https.get({ ...options, rejectUnauthorized: false }, done);
    const giveUp = () => (request.destroy(), resolve(null));
    request.once("error", giveUp).once("timeout", giveUp);
    setTimeout(giveUp, timeout).unref();
  });
}

export async function probeWeb(host: string, port: number, timeout: number): Promise<"http" | "https" | null> {
  const plain = await ask("http", host, port, timeout);
  // Many HTTPS servers answer plain HTTP with 400 to say "use HTTPS here".
  if (plain && plain.status !== 400) return "http";
  if (await ask("https", host, port, timeout)) return "https";
  return plain ? "http" : null;
}
