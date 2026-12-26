import "@fontsource-variable/inter";
import { createRoot } from "react-dom/client";
import type { Api } from "../shared/types.ts";
import { App } from "./App.tsx";
import "./styles.css";

declare global {
  interface Window {
    portpane: Api;
  }
}

createRoot(document.getElementById("root")!).render(<App />);
