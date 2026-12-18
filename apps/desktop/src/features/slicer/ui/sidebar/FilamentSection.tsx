import { t } from "../../../../i18n/pt-BR";
import { useSlicer } from "../../SlicerContext";
import { SpoolIcon } from "../icons";
import { Section } from "./Section";

/** The four spools loaded in the ACE: which filament and which color to draw. */
export function FilamentSection() {
  const { state, dispatch } = useSlicer();
  const filaments = state.setup?.filaments ?? [];
  if (!state.setup) return null;
  const slots = state.setup.machine.multiMaterial ? state.slots : state.slots.slice(0, 1);
  const used = new Set(state.objects.map((o) => o.filament));

  return (
    <Section title={t.sidebar.filaments} icon={<SpoolIcon size={16} />}>
      <p className="mb-2 text-xs text-muted">{t.sidebar.filamentsHint}</p>
      <ul className="flex flex-col gap-1.5">
        {slots.map((slot, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className={`w-4 text-center font-mono text-[11px] ${used.has(i + 1) ? "text-fg" : "text-faint"}`}>
              {i + 1}
            </span>
            <label className="relative size-7 shrink-0 overflow-hidden rounded-full border-2 border-white/15 shadow-inner">
              <span className="absolute inset-0" style={{ background: slot.color }} />
              <input
                type="color"
                aria-label={`${t.sidebar.color} · ${t.sidebar.slot(i + 1)}`}
                value={slot.color}
                onChange={(e) => dispatch({ type: "setSlot", slot: i, patch: { color: e.target.value } })}
                className="absolute inset-0 opacity-0"
              />
            </label>
            <select
              aria-label={`${t.object.filament} · ${t.sidebar.slot(i + 1)}`}
              className="field min-w-0 flex-1"
              value={slot.filament}
              onChange={(e) => dispatch({ type: "setSlot", slot: i, patch: { filament: e.target.value } })}
            >
              {filaments.map((f) => (
                <option key={f.name} value={f.name}>
                  {f.name.replace(/ @.*$/, "")}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
    </Section>
  );
}
