import { useId } from "react";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { useSlicer } from "../SlicerContext";
import { effectiveValues } from "../state";

const SETTING = "brixell_color_blocks";

/** Parts of different colors grow in turns, a few layers each, to change filament less. */
export function ColorBlocksToggle() {
  const { state, dispatch } = useSlicer();
  const id = useId();
  return (
    <div className="mt-3 flex items-start justify-between gap-3 border-t border-border pt-3">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">
          {t.colorBlocks.toggle}
        </label>
        <p id={`${id}-hint`} className="text-xs leading-snug text-pretty text-muted-foreground">
          {t.colorBlocks.hint}
        </p>
      </div>
      <Switch
        id={id}
        aria-describedby={`${id}-hint`}
        checked={effectiveValues(state)[SETTING] === true}
        onCheckedChange={(on) => dispatch({ type: "setOverride", id: SETTING, value: on })}
      />
    </div>
  );
}
