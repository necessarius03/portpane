import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { placeViews } from "../shared/layout.ts";
import type { AppState, Rect, Snapshot, TabInfo, ViewportWidth } from "../shared/types.ts";
import { Segmented } from "./controls.tsx";
import { Icon, type IconName } from "./icons.tsx";
import { displayName, shortUrl } from "./text.ts";

const WIDTH_CHOICES: { value: ViewportWidth; label: string; hint: string }[] = [
  { value: "mobile", label: "Mobile", hint: "390 px" },
  { value: "tablet", label: "Tablet", hint: "768 px" },
  { value: "desktop", label: "Desktop", hint: "Hết khung" },
];

export function Viewer({ state, snapshot }: { state: AppState; snapshot: Snapshot | null }) {
  const { tabs, selected, respawn } = state;
  const tab = tabs.find((item) => item.port === selected?.port);
  return (
    <section className="viewer" aria-label="Xem trang">
      {tab && <Toolbar tab={tab} viewport={state.viewport} />}
      {tabs.length > 0 && <TabBar tabs={tabs} active={tab?.port} />}
      {respawn && (
        <div className="notice" role="status">
          <div>
            <strong>Port {respawn.port} vừa bị chiếm lại</strong>
            {respawn.by || "Một process khác"} đã khởi động lại {respawn.name} với PID {respawn.pid}.
            {respawn.keeper && ` Muốn tắt hẳn, hãy dừng app này trong ${respawn.by}.`}
          </div>
          <button type="button" onClick={() => window.portpane.dismissRespawn()}>Đóng</button>
        </div>
      )}
      <Stage state={state} tab={tab} snapshot={snapshot} />
    </section>
  );
}

function Toolbar({ tab, viewport }: { tab: TabInfo; viewport: ViewportWidth }) {
  const api = window.portpane;
  const canInspect = tab.status === "ready" || tab.status === "loading";
  return (
    <div className="toolbar">
      <div className="history">
        <button type="button" className="icon-button" aria-label="Lùi" title="Lùi" disabled={!tab.canGoBack} onClick={() => api.back()}>
          <Icon name="back" weight={1.8} />
        </button>
        <button type="button" className="icon-button" aria-label="Tiến" title="Tiến" disabled={!tab.canGoForward} onClick={() => api.forward()}>
          <Icon name="forward" weight={1.8} />
        </button>
      </div>
      <AddressBar key={tab.port} tab={tab} />
      <div className="tools">
        <Segmented label="Chiều rộng trang" value={viewport} choices={WIDTH_CHOICES} onChange={(width) => api.setViewport(width)} />
        <button
          type="button" className="inspect" title="Mở DevTools của tab này" aria-pressed={tab.devTools}
          disabled={!canInspect} onClick={() => api.toggleDevTools()}
        >
          F12
        </button>
        <button type="button" className="icon-button" aria-label="Mở bằng trình duyệt" title="Mở bằng trình duyệt" onClick={() => api.openExternal()}>
          <Icon name="external" size={19} />
        </button>
      </div>
    </div>
  );
}

function AddressBar({ tab }: { tab: TabInfo }) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => window.portpane.onFocusAddress(() => (input.current?.focus(), input.current?.select())), []);

  const go = async () => {
    if (draft === null) return;
    if (await window.portpane.navigate(draft)) input.current?.blur();
    else setInvalid(true);
  };
  return (
    <form
      className="address" data-invalid={invalid || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        void go();
      }}
    >
      <input
        ref={input} aria-label="Địa chỉ" aria-invalid={invalid} title={invalid ? "Địa chỉ này không mở được" : undefined}
        spellCheck={false} autoComplete="off" value={draft ?? shortUrl(tab.url)}
        onFocus={(event) => {
          setDraft(shortUrl(tab.url));
          event.target.select();
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          setInvalid(false);
        }}
        onBlur={() => {
          setDraft(null);
          setInvalid(false);
        }}
        onKeyDown={(event) => event.key === "Escape" && input.current?.blur()}
      />
      <button type="button" className="icon-button small" aria-label="Tải lại trang" title="Tải lại trang" onClick={() => window.portpane.reload()}>
        <Icon name="reload" size={16} weight={2} />
      </button>
    </form>
  );
}

function TabBar({ tabs, active }: { tabs: TabInfo[]; active: number | undefined }) {
  return (
    <div className="tabs" role="group" aria-label="Các trang đang mở">
      {tabs.map((tab) => (
        <div key={tab.port} className="tab" data-active={tab.port === active || undefined}>
          <button type="button" className="icon-button tiny" aria-label={`Đóng tab ${tab.port}`} onClick={() => window.portpane.closeTab(tab.port)}>
            <Icon name="close" size={12} weight={2.2} />
          </button>
          <button
            type="button" className="tab-name" aria-pressed={tab.port === active}
            onClick={() => window.portpane.select(tab.port, 0)}
            onAuxClick={(event) => event.button === 1 && window.portpane.closeTab(tab.port)}
          >
            {tab.name} <span>{tab.port}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

function Stage({ state, tab, snapshot }: { state: AppState; tab: TabInfo | undefined; snapshot: Snapshot | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<Rect | null>(null);

  // The page itself is not part of this document. Tell the main process where to put it.
  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const { x, y, width, height } = element.getBoundingClientRect();
      const next = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
      setRect(next);
      void window.portpane.setStage(next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(document.body);
    measure();
    return () => observer.disconnect();
  }, []);
  // A notice or the toolbar can move the stage without resizing the window.
  const moved = `${!!tab}/${state.tabs.length > 0}/${!!state.respawn}`;
  useLayoutEffect(() => {
    const { x = 0, y = 0, width = 0, height = 0 } = ref.current?.getBoundingClientRect() ?? {};
    const next = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
    setRect(next);
    void window.portpane.setStage(next);
  }, [moved]);

  const live = tab && (tab.status === "ready" || tab.status === "loading");
  const places = live && rect ? placeViews({ ...rect, x: 0, y: 0 }, state.viewport, tab.devTools) : null;
  return (
    <div ref={ref} className="stage" data-framed={(live && state.viewport !== "desktop") || undefined} data-testid="stage">
      {places ? (
        <>
          <Picture place={places.page} source={snapshot?.page} framed={state.viewport !== "desktop"} />
          {places.devTools && <Picture place={places.devTools} source={snapshot?.devTools} tools />}
        </>
      ) : (
        <Message state={state} tab={tab} />
      )}
    </div>
  );
}

function Picture(props: { place: Rect; source: string | null | undefined; framed?: boolean; tools?: boolean }) {
  const { x, y, width, height } = props.place;
  return (
    <div
      className={props.tools ? "picture tools" : props.framed ? "picture framed" : "picture"}
      style={{ left: x, top: y, width, height }}
    >
      {props.source && <img src={props.source} alt="" />}
    </div>
  );
}

type Note = { icon: IconName; title: string; body: string; actions?: { label: string; run: () => void; main?: boolean }[] };

function noteFor(state: AppState, tab: TabInfo | undefined): Note | null {
  const { selected, ports, scanned } = state;
  if (tab?.status === "waiting") {
    return scanned
      ? {
          icon: "wait", title: `Đang chờ port ${tab.port} chạy lại`,
          body: "Server đã tắt. Trang sẽ tự tải lại khi có server chạy ở port này.",
        }
      : null;
  }
  const external = { label: "Mở bằng trình duyệt", run: () => window.portpane.openExternal() };
  if (tab?.status === "certificate") {
    const host = URL.canParse(tab.url) ? new URL(tab.url).host : `localhost:${tab.port}`;
    return {
      icon: "lock", title: `Chứng chỉ của ${host} chưa được tin cậy`,
      body: "Lỗi này thường gặp với chứng chỉ dev tự tạo. Chỉ mở tiếp nếu đây đúng là server của bạn.",
      actions: [{ label: "Vẫn mở trang", run: () => window.portpane.trustCertificate(), main: true }, external],
    };
  }
  if (tab?.status === "error") {
    return {
      icon: "warning", title: "Trang này không mở được", body: `Lý do: ${tab.error ?? "không rõ"}.`,
      actions: [{ label: "Thử lại", run: () => window.portpane.reload(), main: true }, external],
    };
  }
  if (!selected) {
    return { icon: "pick", title: "Chọn một port để xem", body: "Bấm vào một port web trong danh sách, trang sẽ mở ở đây." };
  }
  const entry = ports.find((item) => item.port === selected.port);
  if (!entry) {
    return scanned
      ? { icon: "free", title: `Port ${selected.port} đang trống`, body: "Không còn process nào dùng port này." }
      : null;
  }
  return {
    icon: "data", title: `${displayName(entry)} không có trang để xem`,
    body: `Port ${entry.port} không trả về trang web. Thông tin process nằm dưới danh sách bên trái.`,
  };
}

function Message({ state, tab }: { state: AppState; tab: TabInfo | undefined }) {
  const note = noteFor(state, tab);
  if (!note) return null;
  return (
    <div className="message">
      <Icon name={note.icon} size={44} weight={1.3} />
      <strong>{note.title}</strong>
      <p>{note.body}</p>
      {note.actions && (
        <div>
          {note.actions.map(({ label, run, main }) => (
            <button key={label} type="button" className={main ? "primary" : "tinted"} onClick={run}>{label}</button>
          ))}
        </div>
      )}
    </div>
  );
}
