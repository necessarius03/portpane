// Real servers in throwaway project folders, started the way developers do it:
// from the project folder, with a relative path.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..", "..");
export const work = mkdtempSync(path.join(os.tmpdir(), "portpane-test-"));
const running = new Set();

export async function freePort() {
  const server = net.createServer().listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

export function project(name, files) {
  const folder = path.join(work, name);
  for (const [file, text] of Object.entries({ "package.json": JSON.stringify({ name, private: true }), ...files })) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    writeFileSync(path.join(folder, file), text);
  }
  return folder;
}

export function start(folder, args, env = {}) {
  const child = spawn(process.execPath, args, {
    cwd: folder, stdio: ["ignore", "ignore", "inherit"], windowsHide: true, env: { ...process.env, ...env },
  });
  running.add(child);
  child.once("exit", () => running.delete(child));
  return child;
}

export async function listening(port, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 50))) {
    const open = await new Promise((done) => {
      const socket = net.connect({ host: "localhost", port }, () => (socket.destroy(), done(true)));
      socket.once("error", () => done(false));
    });
    if (open) return;
  }
  throw new Error(`Nothing listens on port ${port}`);
}

const FORM_SERVER = `
import http from "node:http"; import path from "node:path";
const name = path.basename(process.cwd()); let loads = 0;
http.createServer((req, res) => {
  if (req.url === "/loads") return res.end(String(loads));
  loads += 1;
  res.writeHead(200, { "content-type": "text/html" });
  res.end(\`<!doctype html><title>\${name}</title><h1>\${name}</h1><p id="path">\${req.url}</p><input id="note"><a id="next" href="/next">Next</a>\`);
}).listen(Number(process.env.PORT), process.env.HOST);
`;

export const formProject = (name) => project(name, { "src/server.mjs": FORM_SERVER });
export const startForm = (folder, port, host = "127.0.0.1") => start(folder, ["src/server.mjs"], { PORT: String(port), HOST: host });

export function viteProject(name) {
  return project(name, {
    "index.html": `<!doctype html><title>${name}</title><div id="app"></div><script type="module" src="/main.js"></script>`,
    "message.js": `export const message = "before edit";`,
    "main.js": `import { message } from "./message.js";
const show = (text) => (document.querySelector("#app").textContent = text);
show(message); window.loadedAt ??= Date.now();
import.meta.hot?.accept("./message.js", (next) => show(next.message));`,
  });
}
export const startVite = (folder, port) =>
  start(folder, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "--port", String(port), "--strictPort"]);

/** A server with a certificate nobody trusts, or null when openssl is missing. */
export function secureProject(name) {
  const openssl = ["openssl", "C:\\Program Files\\Git\\usr\\bin\\openssl.exe", "C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe"]
    .find((file) => {
      try {
        execFileSync(file, ["version"], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    });
  if (!openssl) return null;
  const folder = project(name, {
    "src/server.mjs": `
import https from "node:https"; import fs from "node:fs";
https.createServer({ key: fs.readFileSync("key.pem"), cert: fs.readFileSync("cert.pem") }, (req, res) => {
  res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><title>secure</title><h1>secure page</h1>");
}).listen(Number(process.env.PORT), "127.0.0.1");`,
  });
  execFileSync(openssl, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost", "-keyout", "key.pem", "-out", "cert.pem"], { cwd: folder, stdio: "ignore" });
  return existsSync(path.join(folder, "cert.pem")) ? folder : null;
}

/** Starts a server again whenever it stops, as PM2 does. The name is how PortPane recognises it. */
export function startKeeper(name, port) {
  const folder = formProject(name);
  const keeper = project("pm2", {
    "lib/Daemon.mjs": `
import { spawn } from "node:child_process";
const run = () => { const child = spawn(process.execPath, ["src/server.mjs"], { cwd: process.env.TARGET, stdio: "ignore", windowsHide: true });
  child.once("exit", () => setTimeout(run, 200)); process.once("exit", () => child.kill()); current = child; };
let current; run(); process.on("SIGTERM", () => { current.removeAllListeners("exit"); current.kill(); process.exit(); });
process.on("disconnect", () => process.exit());`,
  });
  return start(keeper, [path.join(keeper, "lib", "Daemon.mjs")], { TARGET: folder, PORT: String(port), HOST: "127.0.0.1" });
}

export async function stopAll(portsToFree = []) {
  for (const child of running) child.kill();
  // A keeper killed on Windows cannot take its server along, so end that one by its port.
  if (process.platform === "win32" && portsToFree.length) {
    const lines = execFileSync("netstat", ["-ano", "-p", "TCP"], { windowsHide: true }).toString().split(/\r?\n/);
    for (const port of portsToFree) {
      const pid = lines.map((line) => line.trim().split(/\s+/)).find((cols) => cols[1]?.endsWith(`:${port}`) && cols[2]?.endsWith(":0"))?.at(-1);
      if (pid) try { process.kill(Number(pid)); } catch {}
    }
  }
  await new Promise((done) => setTimeout(done, 300));
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
