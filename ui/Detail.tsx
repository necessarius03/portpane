// Everything about one port, over the list in the same window.
import { useEffect, useRef } from "react";
import type { Port } from "./backend.ts";
import { Icon } from "./Icon.tsx";
import { canAsk, nameOf, obstacle, shortFolder, uptime } from "./list.ts";
import type { PortActions } from "./PortRow.tsx";

type Props = {
  entry: Port;
  /** False once the port has closed while its details were open. */
  alive: boolean;
  asking: boolean;
  now: number;
  windows: boolean;
  elevated: boolean;
  actions: PortActions;
  back(): void;
};

function quietText(entry: Port, alive: boolean): string {
  if (!alive) return "Port này đã đóng";
  if (entry.stop === "system") return "Process của hệ điều hành";
  if (entry.stop === "ended") return "Chương trình mở port này đã thoát";
  return entry.web ? "" : "Không có trang web";
}

function Fact({ label, wide, mono, warn, full, children }: {
  label: string; wide?: boolean; mono?: boolean; warn?: boolean; full?: string; children: string;
}) {
  return (
    <div className={wide ? "fact wide" : "fact"}>
      <dt>{label}</dt>
      <dd className={`${mono ? "mono" : ""} ${warn ? "warn" : ""}`} title={full ?? children}>{children}</dd>
    </div>
  );
}

export function Detail({ entry, alive, asking, now, windows, elevated, actions, back }: Props) {
  const self = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const was = useRef(asking);
  const blocked = obstacle(entry, elevated);
  const quiet = quietText(entry, alive);

  useEffect(() => self.current?.querySelector<HTMLElement>(".back")?.focus(), []);
  useEffect(() => {
    if (was.current === asking) return;
    was.current = asking;
    bar.current?.querySelector<HTMLElement>(asking ? "[data-cancel]" : "[data-ask]")?.focus();
  }, [asking]);

  return (
    <section ref={self} className="detail" aria-label={`Chi tiết port ${entry.port}, ${nameOf(entry)}`}>
      <header>
        <button type="button" className="back" onClick={back}><Icon name="back" size={18} weight={2.2} />Danh sách</button>
      </header>
      <div className="detail-body">
        <div className="title"><h2>{entry.port}</h2><span title={nameOf(entry)}>{nameOf(entry)}</span></div>
        <div className="bar" ref={bar} onMouseLeave={asking ? actions.cancel : undefined}>
          {!asking && (
            <>
              {quiet
                ? <span className="quiet">{quiet}</span>
                : <button type="button" className="big primary" onClick={() => actions.open(entry)}>Mở bằng trình duyệt</button>}
              {alive && canAsk(entry) && (
                <button type="button" className="big narrow danger" data-ask onClick={() => actions.ask(entry)}>Tắt</button>
              )}
            </>
          )}
          {asking && (
            <>
              {!blocked && (
                <button type="button" className="big sure" onClick={() => actions.stop(entry)}>
                  {entry.children ? `Tắt cùng ${entry.children} process con` : `Tắt port ${entry.port}`}
                </button>
              )}
              {blocked && (entry.stop === "needsAdmin" && windows && !elevated
                ? <button type="button" className="big primary" onClick={actions.admin}>Mở lại bằng quyền admin</button>
                : <span className="quiet strong">{blocked}</span>)}
              <button type="button" className="big narrow plain" data-cancel onClick={actions.cancel}>Huỷ</button>
            </>
          )}
        </div>
        <dl>
          <Fact label="Process">{entry.pid > 0 ? `${entry.process || "Không rõ"}, PID ${entry.pid}` : "Không rõ"}</Fact>
          <Fact label="Đã chạy">{uptime(entry.startedAt, now) || "Không rõ"}</Fact>
          {entry.openToLan
            ? <Fact label="Mạng LAN truy cập được" warn>{entry.lanAddress ?? "Khi máy có mạng"}</Fact>
            : <Fact label="Truy cập">Chỉ máy này</Fact>}
          <Fact label="Process con">{entry.children ? String(entry.children) : "Không có"}</Fact>
          {entry.folder && <Fact label="Thư mục" wide full={entry.folder}>{shortFolder(entry.folder)}</Fact>}
          {entry.command && <Fact label="Lệnh chạy" wide mono>{entry.command}</Fact>}
        </dl>
      </div>
    </section>
  );
}
