// The only bridge between the app window and the main process.
// Web pages in tabs never load this file.
import { contextBridge, ipcRenderer } from "electron";

const METHODS = [
  "getState", "select", "closeTab", "back", "forward", "reload", "navigate", "openExternal", "toggleDevTools",
  "setViewport", "setStage", "freeze", "hideStage", "stopPort", "dismissRespawn", "trustCertificate",
  "revokeCertificate", "updateSettings", "clearBrowsingData", "relaunchAsAdmin",
];

function listen(channel: string) {
  return (listener: (value: unknown) => void) => {
    const handler = (_event: unknown, value: unknown) => listener(value);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };
}

contextBridge.exposeInMainWorld("portpane", {
  ...Object.fromEntries(METHODS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)])),
  onState: listen("state"),
  onFocusAddress: listen("focus-address"),
});
