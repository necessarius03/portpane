import { useEffect, useRef, type ReactNode } from "react";

/** The browser's own dialog: keeps focus inside, closes on Esc, returns focus after. */
export function Modal(props: { className: string; label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current!;
    if (!element.open) element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      ref={ref} className={props.className} aria-label={props.label}
      onCancel={(event) => {
        event.preventDefault();
        props.onClose();
      }}
      onMouseDown={(event) => event.target === event.currentTarget && props.onClose()}
    >
      <div className="sheet">{props.children}</div>
    </dialog>
  );
}
