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
  if (!alive) return "This port has closed";
  if (entry.stop === "system") return "Part of the operating system";
  if (entry.stop === "ended") return "The program that opened it has ended";
  return entry.web ? "" : "No web page";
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
    <section ref={self} className="detail" aria-label={`Port ${entry.port} details, ${nameOf(entry)}`}>
      <header>
        <button type="button" className="back" onClick={back}><Icon name="back" size={18} weight={2.2} />Ports</button>
      </header>
      <div className="detail-body">
        <div className="title"><h2>{entry.port}</h2><span title={nameOf(entry)}>{nameOf(entry)}</span></div>
        <div className="bar" ref={bar} onMouseLeave={asking ? actions.cancel : undefined}>
          {!asking && (
            <>
              {quiet
                ? <span className="quiet">{quiet}</span>
                : <button type="button" className="big primary" onClick={() => actions.open(entry)}>Open in browser</button>}
              {alive && canAsk(entry) && (
                <button type="button" className="big narrow danger" data-ask onClick={() => actions.ask(entry)}>Stop</button>
              )}
            </>
          )}
          {asking && (
            <>
              {!blocked && (
                <button type="button" className="big sure" onClick={() => actions.stop(entry)}>
                  {entry.children ? `Stop with ${entry.children} child ${entry.children === 1 ? "process" : "processes"}` : `Stop port ${entry.port}`}
                </button>
              )}
              {blocked && (entry.stop === "needsAdmin" && windows && !elevated
                ? <button type="button" className="big primary" onClick={actions.admin}>Reopen as admin</button>
                : <span className="quiet strong">{blocked}</span>)}
              <button type="button" className="big narrow plain" data-cancel onClick={actions.cancel}>Cancel</button>
            </>
          )}
        </div>
        <dl>
          <Fact label="Process">{entry.pid > 0 ? `${entry.process || "Unknown"}, PID ${entry.pid}` : "Unknown"}</Fact>
          <Fact label="Running for">{uptime(entry.startedAt, now) || "Unknown"}</Fact>
          {entry.openToLan
            ? <Fact label="Open to your network" warn>{entry.lanAddress ?? "When you are online"}</Fact>
            : <Fact label="Access">This machine only</Fact>}
          <Fact label="Child processes">{entry.children ? String(entry.children) : "None"}</Fact>
          {entry.folder && <Fact label="Folder" wide full={entry.folder}>{shortFolder(entry.folder)}</Fact>}
          {entry.command && <Fact label="Command" wide mono>{entry.command}</Fact>}
        </dl>
      </div>
    </section>
  );
}
