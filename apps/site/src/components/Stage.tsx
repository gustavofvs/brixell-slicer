"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface Scene {
  id: string;
  label: string;
  text: ReactNode;
  view: ReactNode;
}

/** One window and what it can show: tabs on top, a sentence under. */
export function Stage({ label, scenes }: { label: string; scenes: Scene[] }) {
  const [on, setOn] = useState(0);
  const tabs = useRef<HTMLDivElement>(null);
  const go = (e: KeyboardEvent) => {
    const step = { ArrowRight: on + 1, ArrowLeft: on - 1, Home: 0, End: scenes.length - 1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = (step + scenes.length) % scenes.length;
    setOn(next);
    tabs.current?.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
  };
  return (
    <div className="stage">
      <div ref={tabs} className="stage-tabs" role="tablist" aria-label={label} onKeyDown={go}>
        {scenes.map((s, i) => (
          <button key={s.id} type="button" role="tab" id={`tab-${s.id}`} aria-controls={`scene-${s.id}`} aria-selected={i === on} tabIndex={i === on ? 0 : -1} onClick={() => setOn(i)}>
            {s.label}
          </button>
        ))}
      </div>
      <div className="stage-view">
        {scenes.map((s, i) => (
          <div key={s.id} role="tabpanel" id={`scene-${s.id}`} aria-labelledby={`tab-${s.id}`} data-on={i === on || undefined} inert={i !== on}>
            {s.view}
            <p>{s.text}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
