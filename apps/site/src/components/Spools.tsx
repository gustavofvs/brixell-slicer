"use client";

import { useSyncExternalStore } from "react";
import type { Lang } from "@/lib/site";
import { currentSpool, onThread, pickSpool, SPOOLS } from "./spool";

/** Rolls of filament to pick from: the choice colours the page and what Brix prints with. */
export function Spools({ lang }: { lang: Lang }) {
  const chosen = useSyncExternalStore(
    (on) => onThread(on),
    () => currentSpool().id,
    () => SPOOLS[0].id,
  );
  return (
    <fieldset className="spools">
      <legend>{lang === "pt" ? "Troque o filamento" : "Change the filament"}</legend>
      {SPOOLS.map((s) => (
        <label key={s.id} style={{ "--roll": s.ground } as React.CSSProperties}>
          <input type="radio" name="spool" value={s.id} checked={chosen === s.id} onChange={() => pickSpool(s.id)} />
          <i aria-hidden="true" />
          <span className="sr">{s[lang]}</span>
        </label>
      ))}
    </fieldset>
  );
}
