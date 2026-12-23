import { useId } from "react";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { useSlicer } from "../SlicerContext";
import { effectiveValues } from "../state";
import type { SettingValue } from "../types";

/** Parts of different colors grow in turns, a few layers each, to change filament less. */
export function ColorBlocksToggle() {
  return <SettingSwitch id="brixell_color_blocks" on={true} off={false} text={t.colorBlocks} />;
}

/** Each new color starts on a small Brix, lighter than the prime tower and worth keeping. */
export function BrixTowerToggle() {
  return <SettingSwitch id="brixell_prime_in" on="brix" off="tower" text={t.brixTower} />;
}

function SettingSwitch({ id: setting, on, off, text }: { id: string; on: SettingValue; off: SettingValue; text: { toggle: string; hint: string } }) {
  const { state, dispatch } = useSlicer();
  const id = useId();
  return (
    <div className="mt-3 flex items-start justify-between gap-3 border-t border-border pt-3">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {text.toggle}
        </label>
        <p id={`${id}-hint`} className="text-xs leading-snug text-pretty text-muted-foreground">
          {text.hint}
        </p>
      </div>
      <Switch
        id={id}
        aria-describedby={`${id}-hint`}
        checked={effectiveValues(state)[setting] === on}
        onCheckedChange={(checked) => dispatch({ type: "setOverride", id: setting, value: checked ? on : off })}
      />
    </div>
  );
}
