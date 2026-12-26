import { execFile } from "node:child_process";

/** Runs a system command. A non-zero exit still returns what it printed. */
export function exec(file: string, args: string[], timeout = 5000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { windowsHide: true, timeout, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, LC_ALL: "C" } },
      (error, stdout) => {
        // lsof exits with 1 when one item is unreadable, with the rest printed.
        if (error && (typeof error.code !== "number" || error.killed)) reject(error);
        else resolve(stdout);
      },
    );
  });
}
