// Only the app's own window loads this file. Tabs never do.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("portpane", {
  killPort: (port: number) => ipcRenderer.invoke("port:kill", port),
});
