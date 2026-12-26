import { useState } from "react";
import type { AppState, PortEntry, StopResult } from "../shared/types.ts";
import { Modal } from "./Modal.tsx";
import { displayName } from "./text.ts";

type Phase = "ask" | "working" | "declined" | Exclude<StopResult, "stopped" | "respawned">;
type Content = { title: string; body: string; action?: { label: string; run: () => void; danger?: boolean }; cancel?: string };

export function StopDialog(props: { entry: PortEntry; platform: AppState["platform"]; onClose: () => void }) {
  const { entry, platform, onClose } = props;
  const [phase, setPhase] = useState<Phase>("ask");
  const name = displayName(entry);

  const stop = async () => {
    setPhase("working");
    const result = await window.portpane.stopPort(entry.port, entry.pid).catch((): StopResult => "failed");
    if (result === "stopped" || result === "respawned") onClose();
    else setPhase(result);
  };
  const relaunch = async () => {
    setPhase("working");
    if (!(await window.portpane.relaunchAsAdmin())) setPhase("declined");
  };

  const { title, body, action, cancel } = ((): Content => {
    if (entry.host === "docker") {
      return {
        title: `Port ${entry.port} do Docker giữ`, cancel: "Đã hiểu",
        body: "Hãy dừng container đang dùng port này. PortPane không tắt Docker, vì các container khác sẽ dừng theo.",
      };
    }
    if (entry.host === "wsl") {
      return {
        title: `Port ${entry.port} do WSL giữ`, cancel: "Đã hiểu",
        body: "Server này chạy bên trong Linux trên Windows. Hãy tắt nó trong cửa sổ WSL.",
      };
    }
    switch (phase) {
      case "ask":
      case "working": {
        const children = entry.childCount > 0 ? `${entry.childCount}\u00a0process con sẽ tắt theo.` : "Không có process con.";
        return {
          title: `Tắt port ${entry.port}?`,
          body: `${name} đang chạy bằng ${entry.processName || "process không rõ"}, PID ${entry.pid}. ${children}`,
          action: { label: `Tắt port ${entry.port}`, run: stop, danger: true },
        };
      }
      case "needs-admin":
        return platform === "win32"
          ? {
              title: `Cần quyền admin để tắt port ${entry.port}`,
              body: `${name} đang chạy với quyền cao hơn PortPane. Mở lại app bằng quyền admin rồi thử lại.`,
              action: { label: "Mở lại bằng quyền admin", run: relaunch },
            }
          : {
              title: `Không đủ quyền để tắt port ${entry.port}`, cancel: "Đã hiểu",
              body: `${name} thuộc về người dùng khác hoặc hệ thống. Hãy tắt nó từ nơi đã khởi động.`,
            };
      case "declined":
        return { title: "Chưa mở lại được", body: "Windows chưa cấp quyền admin, nên port vẫn đang chạy.", cancel: "Đóng" };
      case "gone":
        return {
          title: "Process đã thay đổi", cancel: "Đóng",
          body: `Process giữ port ${entry.port} vừa dừng hoặc đã được thay bằng process khác. Chưa có gì bị tắt.`,
        };
      case "not-allowed":
        return { title: `Không thể tắt port ${entry.port}`, body: "PortPane không tắt process này để giữ an toàn cho máy.", cancel: "Đóng" };
      case "failed":
        return { title: `Chưa tắt được port ${entry.port}`, body: `${name} không phản hồi lệnh tắt. Hãy thử lại sau ít giây.`, cancel: "Đóng" };
    }
  })();

  return (
    <Modal className="alert" label={title} onClose={() => phase !== "working" && onClose()}>
      <strong>{title}</strong>
      <p>{body}</p>
      <div className="actions">
        <button type="button" className="plain" disabled={phase === "working"} onClick={onClose}>{cancel ?? "Huỷ"}</button>
        {action && (
          <button type="button" className={action.danger ? "danger" : "primary"} disabled={phase === "working"} onClick={action.run}>
            {phase === "working" ? "Đang tắt…" : action.label}
          </button>
        )}
      </div>
    </Modal>
  );
}
