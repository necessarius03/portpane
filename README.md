# PortPane

A small desktop app for developers. See which ports are running and which project each one belongs to, open its page in your browser, and stop it with one button.

![The list of ports, grouped into projects and databases](docs/screenshot.png)

- **Knows your projects.** Instead of a row of identical `node.exe`, you see `shop-web`, `shop-api` and PostgreSQL.
- **Stops ports safely.** PortPane checks that it is still the same process before it stops anything, never touches the operating system's own processes, and tells you when PM2 or nodemon starts the server again.
- **Finds free ports.** Type a port number to see whether it is free, or who is using it.
- **Stays small.** One 340×360 window that fits in a corner of your screen.

## Install

Installers for Windows, macOS and Linux go on this repo's Releases page. If there is none for your system yet, [build it yourself](#build-it-yourself).

### Opening it for the first time

The first versions are not signed, so your system will warn you.

- **Windows:** in the "Windows protected your PC" window, choose **More info**, then **Run anyway**.
- **macOS:** open the app once, then go to **System Settings > Privacy & Security** and choose **Open Anyway**.
- **Linux:** allow the AppImage to run with `chmod +x PortPane_*.AppImage`. The `.deb` needs WebKitGTK 4.1, which is usually installed along with it.

## Use

- Point at a row to open its page in your browser or to stop the port. PortPane asks you to confirm in the same row.
- Click a row to see its process, folder, command and network address.
- The **Other** group starts closed. The operating system's ports only show when you turn them on in Settings.
- Shortcuts: Ctrl+F or Command+F to search, Esc to cancel or go back.

## What it reads

Everything stays on your machine. PortPane sends no data anywhere.

- The open TCP ports and the processes that hold them.
- The name, start time, working folder, program file and command of those processes.
- File names in a process's folder and the folders above it, to find `package.json`, `.csproj`, `.git` and other signs of a project.
- One `GET /` request to each new port on this machine, except databases and system ports, to learn whether it serves a web page.

Your settings and the window's position are kept in the app's own data folder.

### When it needs admin rights

PortPane runs with normal rights. On Windows, choose **Reopen as admin** to stop a process with higher rights. On macOS and Linux it only tells you that it lacks the rights, and never runs itself as root.

## Limits

- Ports held by Docker or WSL can be seen but not stopped, because the real server runs inside them.
- The folder of a process with higher rights cannot be read, so you see the process name instead of the project.
- Only TCP is watched, not UDP.
- So far, only Windows has been tested by hand. macOS and Linux are built and tested automatically.

## Build it yourself

You need Node.js 22.18 or later, Rust 1.95 or later and [what Tauri needs](https://v2.tauri.app/start/prerequisites/). macOS and Linux also need libclang.

```
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm test` | Small tests of the window and the Rust core |
| `npm run build` | Builds the program without an installer |
| `npm run test:e2e` | Opens the built app and tries it with real servers, on Windows only |
| `npm run dist` | Makes the installer in `src-tauri/target/release/bundle` |

### Source

- `src-tauri/src/scan.rs`: finds ports and matches them with processes and projects.
- `src-tauri/src/stop.rs`: the checks before stopping a port, and stopping it.
- `src-tauri/src/core.rs`: keeps the list current and tells the window.
- `src-tauri/capabilities/main.json`: what the window may call.
- `ui/`: the window, written in React.
- `src/`: the earlier Electron version, kept as a reference.

## License

[MIT](LICENSE)
