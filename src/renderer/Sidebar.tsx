import { useMemo, useState } from "react";
import type { AppState, PortEntry } from "../shared/types.ts";
import { Segmented } from "./controls.tsx";
import { Icon } from "./icons.tsx";
import { displayName, processLine, shortFolder, uptime } from "./text.ts";

type Filter = "dev" | "database" | "all";

const inFilter = (entry: PortEntry, filter: Filter, showSystem: boolean) =>
  filter === "all" ? showSystem || entry.kind !== "system" : entry.kind === filter;

const matches = (entry: PortEntry, query: string) =>
  `${entry.port} ${entry.name} ${entry.processName}`.toLowerCase().includes(query);

export function Sidebar(props: { state: AppState; onSettings: () => void; settingsOpen: boolean; onStop: (entry: PortEntry) => void }) {
  const { ports, selected, settings, scanned } = props.state;
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();

  const visible = useMemo(
    () => ports.filter((entry) => inFilter(entry, filter, settings.showSystem) && (!query || matches(entry, query))),
    [ports, filter, query, settings.showSystem],
  );
  const count = (value: Filter) => ports.filter((entry) => inFilter(entry, value, settings.showSystem)).length;
  const current = selected && ports.find((entry) => entry.port === selected.port && entry.pid === selected.pid);
  const tab = (value: Filter, label: string) => ({ value, label: <>{label} <span className="count">{count(value)}</span></> });

  return (
    <section className="sidebar" aria-label="Danh sách port">
      <header>
        <div className="heading">
          <div>
            <h1>Port</h1>
            <p>Tự cập nhật mỗi 2 giây</p>
          </div>
          <button
            type="button" className="icon-button large" aria-label="Cài đặt" title="Cài đặt"
            aria-pressed={props.settingsOpen} onClick={props.onSettings}
          >
            <Icon name="settings" />
          </button>
        </div>
        <label className="search">
          <Icon name="search" size={15} weight={2} />
          <input
            type="search" aria-label="Tìm port, project hoặc process" placeholder="Port, project hoặc process"
            value={search} onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && setSearch("")}
          />
        </label>
        <Segmented
          wide label="Lọc port" value={filter} onChange={setFilter}
          choices={[tab("dev", "Dev"), tab("database", "Database"), tab("all", "Tất cả")]}
        />
      </header>

      <div className="ports">
        {visible.map((entry) => (
          <button
            key={`${entry.port}/${entry.pid}`} type="button" className="port" aria-pressed={entry === current}
            onClick={() => window.portpane.select(entry.port, entry.pid)}
          >
            <span className="number">{entry.port}</span>
            <span className="about">
              <span className="name">
                <span title={displayName(entry)}>{displayName(entry)}</span>
                {entry.lan && <span className="lan" title="Máy khác trong mạng LAN truy cập được">LAN</span>}
              </span>
              <span className="process">{processLine(entry)}</span>
            </span>
            <span className="uptime">{uptime(entry.startedAt)}</span>
          </button>
        ))}
        {scanned && visible.length === 0 && <NothingFound query={query} ports={ports} filter={filter} />}
        {filter === "all" && !query && (
          <button
            type="button" className="link" aria-pressed={settings.showSystem}
            onClick={() => window.portpane.updateSettings({ showSystem: !settings.showSystem })}
          >
            {settings.showSystem ? "Ẩn port hệ thống" : "Hiện port hệ thống"}
          </button>
        )}
      </div>

      {current && <Details entry={current} onStop={() => props.onStop(current)} />}
    </section>
  );
}

function NothingFound({ query, ports, filter }: { query: string; ports: PortEntry[]; filter: Filter }) {
  const port = /^\d{1,5}$/.test(query) ? Number(query) : 0;
  let title = "Không tìm thấy";
  let body = filter === "all" ? "Thử tên khác." : "Thử tên khác hoặc chọn bộ lọc Tất cả.";
  if (port > 0 && port < 65536) {
    const owner = ports.find((entry) => entry.port === port);
    title = owner ? `Port ${port} đang được dùng` : `Port ${port} đang trống`;
    body = owner ? `${displayName(owner)}, PID ${owner.pid}. Bộ lọc hiện tại đang ẩn port này.` : "Chưa có process nào dùng port này.";
  } else if (!query) {
    title = "Chưa có port nào";
    body = "Chạy một server, port sẽ tự hiện ở đây.";
  }
  return (
    <div className="empty" role="status">
      <strong>{title}</strong>
      <span>{body}</span>
    </div>
  );
}

function Details({ entry, onStop }: { entry: PortEntry; onStop: () => void }) {
  const facts: [string, string, string?][] = [
    ["Thư mục", entry.folder ? shortFolder(entry.folder) : "Không đọc được", entry.folder ?? undefined],
    ["Truy cập", entry.lan ? "Cả mạng LAN" : "Chỉ máy này"],
  ];
  if (entry.childCount > 0) facts.push(["Process con", String(entry.childCount)]);
  if (entry.kind === "database" || entry.kind === "system" || entry.host) facts.shift();
  return (
    <footer className="details">
      <dl className="card">
        {facts.map(([name, value, full]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd title={full}>{value}</dd>
          </div>
        ))}
      </dl>
      {entry.kind === "system" ? (
        <p>Process của hệ điều hành, không tắt được từ PortPane.</p>
      ) : (
        <button type="button" className="stop" onClick={onStop}>Tắt port {entry.port}</button>
      )}
    </footer>
  );
}
