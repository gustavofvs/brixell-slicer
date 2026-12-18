import { t } from "../../../i18n/pt-BR";
import { useSlicer } from "../SlicerContext";

/** The four spools loaded in the ACE: which filament and which color to draw. */
export function AcePanel() {
  const { state, dispatch } = useSlicer();
  const filaments = state.setup?.filaments ?? [];
  if (!state.setup?.machine.multiMaterial) return null;

  return (
    <section aria-labelledby="ace-title" className="flex flex-col gap-2">
      <h2 id="ace-title" className="text-xs font-semibold tracking-wide text-muted uppercase">
        {t.slicer.ace}
      </h2>
      <p className="text-xs text-muted">{t.slicer.aceHint}</p>
      <ul className="flex flex-col gap-2">
        {state.slots.map((slot, i) => (
          <li key={i} className="flex items-center gap-2">
            <input
              type="color"
              aria-label={`${t.slicer.color} · ${t.slicer.slot(i + 1)}`}
              value={slot.color}
              onChange={(e) => dispatch({ type: "setSlot", slot: i, patch: { color: e.target.value } })}
              className="size-8 shrink-0 cursor-pointer rounded-md border border-border bg-transparent p-0.5"
            />
            <select
              aria-label={`${t.slicer.filamentSlot} · ${t.slicer.slot(i + 1)}`}
              className="h-8 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 text-sm"
              value={slot.filament}
              onChange={(e) => dispatch({ type: "setSlot", slot: i, patch: { filament: e.target.value } })}
            >
              {filaments.map((f) => (
                <option key={f.name} value={f.name}>
                  {f.name}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </section>
  );
}
