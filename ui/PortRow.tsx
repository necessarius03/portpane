// One port in the list. Every state has the same height, so nothing jumps.
import { useEffect, useRef } from "react";
import type { Port } from "./backend.ts";
import { Icon } from "./Icon.tsx";
import { canAsk, nameOf, obstacle, uptime, type Row } from "./list.ts";

export type PortActions = {
  show(entry: Port): void;
  open(entry: Port): void;
  ask(entry: Port): void;
  cancel(): void;
  stop(entry: Port): void;
  admin(): void;
};

type Props = {
  row: Row;
  asking: boolean;
  /** Something just happened to this port, for example PM2 started it again. */
  note: { text: string; hint: string } | null;
  now: number;
  windows: boolean;
  elevated: boolean;
  actions: PortActions;
};

export function PortRow({ row: { entry, ghost }, asking, note, now, windows, elevated, actions }: Props) {
  const self = useRef<HTMLDivElement>(null);
  const name = nameOf(entry);
  const blocked = obstacle(entry, elevated);
  const who = entry.pid > 0 ? `${entry.process || name}, PID ${entry.pid}` : name;
  const question = `Stop ${name} on port ${entry.port}, ${who}`;
  const was = useRef(asking);

  // The buttons trade places, so keep the keyboard on this row.
  useEffect(() => {
    if (was.current === asking) return;
    was.current = asking;
    const row = self.current;
    if (row?.contains(document.activeElement) || document.activeElement === document.body) {
      // The stop button only shows, and takes the focus, once its row has it.
      row?.querySelector<HTMLElement>(".row-main")?.focus();
      row?.querySelector<HTMLElement>(asking ? "[data-cancel]" : "[data-ask]")?.focus();
    }
  }, [asking, ghost]);

  const state = ghost ?? (asking ? (blocked ? "blocked" : "asking") : "idle");
  const status = ghost === "stopped" ? "Stopped" : ghost === "stopping" ? "Stopping" : !asking && note ? note.text : "";

  return (
    <div
      ref={self}
      className="row"
      data-state={state}
      data-port={entry.port}
      title={note?.hint ?? who}
      onMouseLeave={asking ? actions.cancel : undefined}
      onBlur={(event) => {
        if (asking && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) actions.cancel();
      }}
    >
      <button type="button" className="row-main" aria-label={`Port ${entry.port} details, ${name}`} disabled={!!ghost}
        onClick={() => !asking && actions.show(entry)}>
        <span className="number">{entry.port}</span>
        <span className="name">
          {asking && blocked ? blocked : name}
          {asking && !blocked && entry.children > 0 && <small>+{entry.children} {entry.children === 1 ? "process" : "processes"}</small>}
          {!asking && !ghost && entry.openToLan && entry.kind !== "system" && <small className="warn">LAN</small>}
        </span>
        {status && <span role="status" className={ghost ? "aside" : "aside warn"}>{status}</span>}
        {!status && !asking && <span className="aside uptime">{uptime(entry.startedAt, now)}</span>}
      </button>
      {state === "idle" && (
        <span className="actions">
          {entry.web && (
            <button type="button" className="icon link" aria-label={`Open port ${entry.port} in browser`}
              title="Open in browser" onClick={() => actions.open(entry)}><Icon name="open" /></button>
          )}
          {canAsk(entry) && (
            <button type="button" className="icon stop" data-ask aria-label={`Stop port ${entry.port}`} title="Stop port"
              onClick={() => actions.ask(entry)}><Icon name="stop" /></button>
          )}
        </span>
      )}
      {asking && !ghost && (
        <span className="actions" role="group" aria-label={blocked ?? question}>
          {!blocked && (
            <button type="button" className="icon sure" aria-label={question} title="Confirm stop"
              onClick={() => actions.stop(entry)}><Icon name="stop" /></button>
          )}
          {entry.stop === "needsAdmin" && windows && !elevated && (
            <button type="button" className="icon admin" aria-label="Reopen PortPane as admin"
              title="Reopen as admin" onClick={actions.admin}><Icon name="admin" /></button>
          )}
          <button type="button" className="icon" data-cancel aria-label="Cancel" title="Cancel" onClick={actions.cancel}>
            <Icon name="cancel" size={14} weight={2.6} />
          </button>
        </span>
      )}
    </div>
  );
}
