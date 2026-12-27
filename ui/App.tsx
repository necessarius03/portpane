import { useEffect, useMemo, useRef, useState } from "react";
import * as backend from "./backend.ts";
import type { Kind, Port, State } from "./backend.ts";
import { Detail } from "./Detail.tsx";
import { Icon } from "./Icon.tsx";
import { answer, groupsOf, keyOf, rowsOf, type Ghost } from "./list.ts";
import { PortRow, type PortActions } from "./PortRow.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";

const STOPPED_SHOWN = 4000;
const NOTE_SHOWN = 6000;

type Note = { key: string; text: string; hint: string };

function useBackend(): State | null {
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    let last = 0;
    const listening = backend.onState((next) => { last += 1; setState(next); });
    void listening.then(async () => {
      const seen = last;
      const first = await backend.getState();
      if (last === seen) setState(first);
    });
    return () => void listening.then((stop) => stop());
  }, []);
  return state;
}

/** The current time, often enough for "15 min". */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function App() {
  const state = useBackend();
  const now = useNow();
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<ReadonlySet<Kind>>(new Set<Kind>(["other"]));
  const [asking, setAsking] = useState<string | null>(null);
  const [shown, setShown] = useState<Port | null>(null);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [note, setNote] = useState<Note | null>(null);
  const [seenRespawn, setSeenRespawn] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  const ready = state !== null;
  const theme = state?.settings.theme;
  useEffect(() => { if (theme) document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { if (ready) void backend.showWindow(); }, [ready]);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), NOTE_SHOWN);
    return () => clearTimeout(timer);
  }, [note]);

  const back = () => {
    setAsking(null);
    setShown(null);
    const row = shown && document.querySelector<HTMLElement>(`.row[data-port="${shown.port}"] .row-main`);
    setTimeout(() => row?.focus({ preventScroll: true }));
  };

  useEffect(() => {
    const onMouse = () => { document.documentElement.dataset.input = "mouse"; };
    const onKey = (event: KeyboardEvent) => {
      document.documentElement.dataset.input = "keys";
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        if (!shown && !settingsOpen) search.current?.select();
      }
      // The settings dialog closes itself.
      if (event.key !== "Escape" || settingsOpen) return;
      if (asking) setAsking(null);
      else if (shown) back();
      else setQuery("");
    };
    // The web view's own menu offers "Reload" and "Print", which make no sense here.
    const onMenu = (event: MouseEvent) => {
      const typing = event.target instanceof HTMLInputElement;
      if (!typing && !getSelection()?.toString()) event.preventDefault();
    };
    addEventListener("keydown", onKey);
    addEventListener("contextmenu", onMenu);
    addEventListener("pointerdown", onMouse, true);
    return () => { removeEventListener("pointerdown", onMouse, true); removeEventListener("keydown", onKey); removeEventListener("contextmenu", onMenu); };
  });

  const rows = useMemo(() => rowsOf(state?.ports ?? [], ghosts, !!state?.settings.showSystem), [state, ghosts]);
  if (!state) return null;

  const { ports, elevated, respawn } = state;
  const windows = state.platform === "windows";
  const groups = groupsOf(rows, query, closed);
  const total = rows.filter((row) => row.ghost !== "stopped").length;
  const message = answer(query, groups, state);

  const admin = async () => {
    if (!(await backend.relaunchAsAdmin())) setAsking(null);
  };
  const stop = async (entry: Port) => {
    const key = keyOf(entry);
    const others = (list: Ghost[]) => list.filter((ghost) => keyOf(ghost.entry) !== key);
    setAsking(null);
    setShown(null);
    setNote(null);
    setGhosts((list) => [...others(list), { entry, done: false }]);
    const outcome = await backend.stopPort(entry).catch(() => "failed" as const);
    if (outcome === "stopped") {
      setGhosts((list) => [...others(list), { entry, done: true }]);
      setTimeout(() => setGhosts(others), STOPPED_SHOWN);
      return;
    }
    setGhosts(others);
    if (outcome === "needsAdmin") setNote({ key, text: "Needs admin rights", hint: "This process has higher rights than PortPane." });
    if (outcome === "failed" || outcome === "notAllowed") setNote({ key, text: "Could not stop", hint: "The process did not end. Try again in a few seconds." });
  };
  const actions: PortActions = {
    show: (entry) => { setAsking(null); setShown(entry); },
    open: async (entry) => {
      const opened = await backend.openPort(entry).catch(() => false);
      if (!opened) setNote({ key: keyOf(entry), text: "Could not open", hint: "The default browser did not open." });
    },
    ask: (entry) => { setAsking(keyOf(entry)); setNote(null); if (respawn) setSeenRespawn(keyOf(respawn)); },
    cancel: () => setAsking(null),
    stop,
    admin,
  };

  const noteFor = (entry: Port) => {
    const key = keyOf(entry);
    if (note?.key === key) return note;
    if (!respawn || keyOf(respawn) !== key || seenRespawn === key) return null;
    const by = respawn.by || "A program";
    return { text: `${by} restarted it`, hint: `${by} started this port again. To stop it for good, stop it in ${respawn.by || "that program"}.` };
  };

  // Follow the port when its server restarts, and stay when it closes.
  const current = shown && (ports.find((entry) => keyOf(entry) === keyOf(shown)) ?? ports.find(({ port }) => port === shown.port));
  const detail = current ?? shown;

  return (
    <>
      <main inert={!!detail}>
        <header className="top">
          <Icon name="search" size={15} weight={2} />
          <input ref={search} type="search" aria-label="Search ports or projects" placeholder={`Search ${total} ${total === 1 ? "port" : "ports"}`}
            spellCheck={false} autoComplete="off" value={query}
            onChange={(event) => { setQuery(event.target.value); setAsking(null); }} />
          <button type="button" className="icon wide" aria-label="Settings" title="Settings" onClick={() => setSettingsOpen(true)}>
            <Icon name="settings" size={18} weight={1.8} />
          </button>
        </header>
        <div className="list">
          {groups.map((group) => (
            <section key={group.kind} aria-label={group.title}>
              <button type="button" className="group" aria-expanded={group.open} onClick={() => {
                const next = new Set(closed);
                if (!next.delete(group.kind)) next.add(group.kind);
                setClosed(next);
              }}>
                {group.title} <span>{group.count}</span><Icon name={group.open ? "opened" : "closed"} size={10} weight={3.6} />
              </button>
              {group.open && group.rows.map((row) => (
                <PortRow key={keyOf(row.entry)} row={row} asking={!shown && asking === keyOf(row.entry)} note={noteFor(row.entry)}
                  now={now} windows={windows} elevated={elevated} actions={actions} />
              ))}
            </section>
          ))}
          {message && <div role="status" className="message"><strong>{message.title}</strong><span>{message.body}</span></div>}
        </div>
      </main>
      {detail && (
        <Detail entry={detail} alive={!!current} asking={asking === keyOf(detail)} now={now} windows={windows}
          elevated={elevated} actions={actions} back={back} />
      )}
      {settingsOpen && (
        <SettingsDialog settings={state.settings} windows={windows} elevated={elevated} admin={admin}
          change={(settings) => void backend.updateSettings(settings)} close={() => setSettingsOpen(false)} />
      )}
    </>
  );
}
