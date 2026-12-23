import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { useSlicer } from "../SlicerContext";
import { SwapTutorial } from "./SwapTutorial";

const SEEN_KEY = "brixell.manualSwap.tutorialSeen";

/** Colors without an ACE or AMS: the print stops and the person swaps the spool. The first time, it explains how. */
export function ManualSwapToggle() {
  const { state, actions } = useSlicer();
  const [teaching, setTeaching] = useState(false);
  const id = useId();
  const m = t.manualSwap;

  const toggle = (on: boolean) => {
    actions.setManualSwap(on);
    if (on && localStorage.getItem(SEEN_KEY) !== "1") setTeaching(true);
  };
  const close = () => {
    localStorage.setItem(SEEN_KEY, "1");
    setTeaching(false);
  };

  return (
    <div className="mt-3 border-t border-border pt-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <label htmlFor={id} className="text-sm font-medium">
            {m.toggle}
          </label>
          <p id={`${id}-hint`} className="text-xs leading-snug text-pretty text-muted-foreground">
            {m.toggleHint}
          </p>
        </div>
        <Switch id={id} aria-describedby={`${id}-hint`} checked={state.manualSwap} onCheckedChange={toggle} />
      </div>
      <Button variant="link" size="xs" className="h-auto px-0 py-1" onClick={() => setTeaching(true)}>
        {m.learn}
      </Button>
      <SwapTutorial open={teaching} onClose={close} />
    </div>
  );
}
