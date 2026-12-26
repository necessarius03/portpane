import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, PortEntry, Snapshot } from "../shared/types.ts";
import { SettingsDialog } from "./SettingsDialog.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { StopDialog } from "./StopDialog.tsx";
import { Viewer } from "./Viewer.tsx";

type Dialog = { kind: "settings" } | { kind: "stop"; entry: PortEntry };

const nextPaint = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const opening = useRef(false);

  useEffect(() => {
    let current = true;
    const stop = window.portpane.onState(setState);
    void window.portpane.getState().then((first) => current && setState((known) => known ?? first));
    return () => {
      current = false;
      stop();
    };
  }, []);

  // Web pages are drawn above this window. While a dialog is open, a still
  // picture takes the page's place, so the dialog can sit on top of it.
  const open = useCallback(async (next: Dialog) => {
    if (opening.current) return;
    opening.current = true;
    try {
      setSnapshot(await window.portpane.freeze());
      await nextPaint();
      await window.portpane.hideStage(true);
      setDialog(next);
    } finally {
      opening.current = false;
    }
  }, []);
  const close = useCallback(async () => {
    setDialog(null);
    await window.portpane.hideStage(false);
    await nextPaint();
    setSnapshot(null);
  }, []);

  if (!state) return null;
  return (
    <main className="app">
      <Sidebar
        state={state} settingsOpen={dialog?.kind === "settings"}
        onSettings={() => open({ kind: "settings" })} onStop={(entry) => open({ kind: "stop", entry })}
      />
      <Viewer state={state} snapshot={snapshot} />
      {dialog?.kind === "settings" && <SettingsDialog state={state} onClose={close} />}
      {dialog?.kind === "stop" && <StopDialog entry={dialog.entry} platform={state.platform} onClose={close} />}
    </main>
  );
}
