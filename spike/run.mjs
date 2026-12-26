// Starts the two demo servers the way a developer would (relative path, from
// the project folder), runs the trial against them, then prints the result.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
// --app=<path> tests one specific packaged app, for example a copy elsewhere.
const appPath = process.argv.find((arg) => arg.startsWith("--app="))?.slice("--app=".length);
const packaged = !!appPath || process.argv.includes("--packaged");
const look = process.argv.includes("--look");
const out = path.join(here, "results", packaged ? "packaged" : "dev");

function packagedApp() {
  const release = path.join(root, "release");
  const folders = existsSync(release) ? readdirSync(release) : [];
  const candidates = folders.flatMap((folder) => [
    path.join(release, folder, "PortPane.exe"),
    path.join(release, folder, "PortPane.app", "Contents", "MacOS", "PortPane"),
    path.join(release, folder, "portpane"),
  ]);
  const found = candidates.find((file) => existsSync(file));
  if (!found) throw new Error("No packaged app found. Run: npm run package");
  return found;
}

const servers = await Promise.all(
  ["shop-web", "shop-api"].map(
    (name) =>
      new Promise((ready, fail) => {
        const child = spawn(process.execPath, ["src/server.mjs"], {
          cwd: path.join(here, "demo", name), stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
        });
        child.once("error", fail);
        child.stdout.once("data", (data) => ready({ child, name, port: Number(data), pid: child.pid }));
      }),
  ),
);
const info = Buffer.from(JSON.stringify(servers.map(({ name, port, pid }) => ({ name, port, pid })))).toString("base64");
const args = [`--servers=${info}`, `--out=${out}`, ...(look ? ["--look"] : [])];
const report = path.join(out, "report.json");
rmSync(report, { force: true });

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const [file, fileArgs] = packaged ? [appPath ?? packagedApp(), args] : [createRequire(import.meta.url)("electron"), [root, ...args]];
const code = await new Promise((done) => spawn(file, fileArgs, { stdio: "inherit", env }).once("exit", done));
servers.forEach(({ child }) => child.kill());

if (!look) {
  if (!existsSync(report)) throw new Error(`The trial wrote no report (exit code ${code})`);
  const result = JSON.parse(readFileSync(report, "utf8"));
  console.log(`\n${packaged ? "Packaged" : "Development"} run, Electron ${result.electron}, Chromium ${result.chromium}, ${result.platform} ${result.arch}`);
  for (const item of result.checks) console.log(`${item.pass ? "PASS" : "FAIL"}  ${item.name}\n      ${JSON.stringify(item.detail)}`);
  process.exitCode = result.checks.every((item) => item.pass) ? 0 : 1;
}
