import { useEffect, useRef, useState } from "react";
import type { Settings } from "./backend.ts";

const THEMES: [Settings["theme"], string][] = [["light", "Sáng"], ["dark", "Tối"], ["system", "Theo hệ thống"]];

type Props = {
  settings: Settings;
  windows: boolean;
  elevated: boolean;
  change(settings: Settings): void;
  admin(): void;
  close(): void;
};

export function SettingsDialog({ settings: saved, windows, elevated, change, admin, close }: Props) {
  // Answers at once, without waiting for the other side to save.
  const [settings, setSettings] = useState(saved);
  const set = (next: Settings) => { setSettings(next); change(next); };
  const dialog = useRef<HTMLDialogElement>(null);
  // A native dialog keeps the keyboard inside, and gives it back afterwards.
  useEffect(() => dialog.current?.showModal(), []);
  return (
    <dialog ref={dialog} aria-label="Cài đặt" onClose={close}
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}>
      <div className="dialog-body">
        <div className="dialog-title">
          <h2>Cài đặt</h2>
          <button type="button" className="done" onClick={() => dialog.current?.close()}>Xong</button>
        </div>
        <div className="themes" role="group" aria-label="Giao diện">
          {THEMES.map(([theme, label]) => (
            <button key={theme} type="button" aria-pressed={settings.theme === theme} onClick={() => set({ ...settings, theme })}>
              {label}
            </button>
          ))}
        </div>
        <label className="setting">
          Hiện port hệ thống
          <input type="checkbox" role="switch" checked={settings.showSystem}
            onChange={(event) => set({ ...settings, showSystem: event.target.checked })} />
        </label>
        {windows && (
          <div className="setting">
            Quyền admin
            {elevated ? <span className="muted">Đang bật</span> : <button type="button" className="text" onClick={admin}>Mở lại bằng admin</button>}
          </div>
        )}
      </div>
    </dialog>
  );
}
