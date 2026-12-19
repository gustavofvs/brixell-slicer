import { Disc3, FlaskConical, Pencil } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { readableOn } from "@/lib/color";
import { useSlicer } from "../../SlicerContext";
import { CalibrationDialog } from "../CalibrationDialog";
import { useShell } from "../ShellContext";
import { Section } from "./Section";

/** The four spools loaded in the ACE: which filament and which color to draw. */
export function FilamentSection() {
  const { state, dispatch } = useSlicer();
  const shell = useShell();
  const [calibrating, setCalibrating] = useState(false);
  const filaments = state.setup?.filaments ?? [];
  if (!state.setup) return null;
  const slots = state.setup.machine.multiMaterial ? state.slots : state.slots.slice(0, 1);

  return (
    <Section title={t.sidebar.filaments} icon={Disc3}>
      <p className="mb-2 text-xs text-muted-foreground">{t.sidebar.filamentsHint}</p>
      <ul className="flex flex-col gap-1.5">
        {slots.map((slot, i) => (
          <li key={i} className="flex items-center gap-2">
            {/* Native color picker: the OS one is the best there is, no library needed. */}
            <Hint label={`${t.sidebar.color} · ${t.sidebar.slot(i + 1)}`}>
              <label
                className="relative flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold shadow-card ring-1 ring-border-strong transition-transform duration-150 ring-inset focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring hover:scale-105 active:scale-95"
                style={{ background: slot.color, color: readableOn(slot.color) }}
              >
                {i + 1}
                <input
                  type="color"
                  aria-label={`${t.sidebar.color} · ${t.sidebar.slot(i + 1)}`}
                  value={slot.color}
                  onChange={(e) => dispatch({ type: "setSlot", slot: i, patch: { color: e.target.value } })}
                  className="absolute inset-0 cursor-default opacity-0"
                />
              </label>
            </Hint>
            <Select value={slot.filament} onValueChange={(v) => dispatch({ type: "setSlot", slot: i, patch: { filament: v } })}>
              <SelectTrigger aria-label={`${t.object.filament} · ${t.sidebar.slot(i + 1)}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {filaments.map((f) => (
                  <SelectItem key={f.name} value={f.name}>
                    {f.name.replace(/ @.*$/, "")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Hint label={t.profiles.editFilament}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                aria-label={`${t.profiles.editFilament} · ${t.sidebar.slot(i + 1)}`}
                onClick={() => shell.openProfiles({ kind: "filament", name: slot.filament, slot: i })}
              >
                <Pencil />
              </Button>
            </Hint>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="sm" className="mt-2 w-full justify-start" onClick={() => setCalibrating(true)}>
        <FlaskConical />
        {t.calibration.open}
      </Button>
      <CalibrationDialog open={calibrating} onClose={() => setCalibrating(false)} />
    </Section>
  );
}
