import type { ReactNode } from "react";

type Choice<T extends string> = { value: T; label: ReactNode; hint?: string };

export function Segmented<T extends string>(props: {
  label: string; value: T; choices: Choice<T>[]; onChange: (value: T) => void; wide?: boolean;
}) {
  return (
    <div role="group" aria-label={props.label} className={props.wide ? "segmented wide" : "segmented"}>
      {props.choices.map(({ value, label, hint }) => (
        <button key={value} type="button" title={hint} aria-pressed={value === props.value} onClick={() => props.onChange(value)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function Switch(props: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button" role="switch" className="switch" aria-checked={props.on} aria-label={props.label}
      onClick={() => props.onChange(!props.on)}
    >
      <span />
    </button>
  );
}
