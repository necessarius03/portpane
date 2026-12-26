import { useState, type ReactNode } from "react";
import type { AppState, Theme } from "../shared/types.ts";
import { Segmented, Switch } from "./controls.tsx";
import { Modal } from "./Modal.tsx";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      <div className="card">{children}</div>
    </section>
  );
}

function Row({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return (
    <div className="row">
      <div>
        <div>{title}</div>
        <div className="note">{note}</div>
      </div>
      {children}
    </div>
  );
}

export function SettingsDialog({ state, onClose }: { state: AppState; onClose: () => void }) {
  const { settings, trusted, platform, elevated } = state;
  const [cleared, setCleared] = useState(false);
  const [declined, setDeclined] = useState(false);
  const update = window.portpane.updateSettings;

  return (
    <Modal className="settings" label="Cài đặt" onClose={onClose}>
      <header>
        <h2>Cài đặt</h2>
        <button type="button" className="primary" onClick={onClose}>Xong</button>
      </header>
      <div className="groups">
        <Group title="Chung">
          <Row title="Giao diện" note="Theo hệ thống sẽ đổi sáng, tối cùng máy">
            <Segmented<Theme>
              label="Giao diện" value={settings.theme} onChange={(theme) => update({ theme })}
              choices={[{ value: "light", label: "Sáng" }, { value: "dark", label: "Tối" }, { value: "system", label: "Theo hệ thống" }]}
            />
          </Row>
          <Row title="Mở lại tab lần trước" note="Nếu tắt, mở app sẽ chưa có trang nào bên phải">
            <Switch label="Mở lại tab lần trước" on={settings.restoreTabs} onChange={(restoreTabs) => update({ restoreTabs })} />
          </Row>
          <Row title="Hiện port hệ thống" note="Port của hệ điều hành chỉ xem được, không tắt được">
            <Switch label="Hiện port hệ thống" on={settings.showSystem} onChange={(showSystem) => update({ showSystem })} />
          </Row>
        </Group>

        <Group title="Xem trang">
          <Row
            title="Cookie và đăng nhập"
            note={cleared ? "Đã xoá. Bạn cần đăng nhập lại ở các trang." : "Giữ lại giữa các lần mở app, tách riêng với trình duyệt"}
          >
            {!cleared && (
              <button
                type="button" className="link"
                onClick={() => void window.portpane.clearBrowsingData().then(() => setCleared(true))}
              >
                Xoá dữ liệu
              </button>
            )}
          </Row>
          {trusted.map((host) => (
            <Row key={host} title={host} note="Bạn đã cho mở dù chứng chỉ chưa được tin cậy">
              <button type="button" className="link" onClick={() => window.portpane.revokeCertificate(host)}>Bỏ tin cậy</button>
            </Row>
          ))}
          {trusted.length === 0 && (
            <Row title="Chứng chỉ đã cho phép" note="Chưa có. Trang HTTPS bạn chọn “Vẫn mở trang” sẽ hiện ở đây." />
          )}
        </Group>

        {platform === "win32" && (
          <Group title="Quyền">
            <Row
              title="Quyền admin"
              note={elevated ? "PortPane đang chạy bằng quyền admin" : declined ? "Windows chưa cấp quyền admin" : "Để tắt process có quyền cao"}
            >
              {!elevated && (
                <button
                  type="button" className="link"
                  onClick={() => void window.portpane.relaunchAsAdmin().then((started) => setDeclined(!started))}
                >
                  Mở lại bằng quyền admin
                </button>
              )}
            </Row>
          </Group>
        )}
      </div>
    </Modal>
  );
}
