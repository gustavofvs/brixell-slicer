import { useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { useSlicer } from "../SlicerContext";
import { OptionRow } from "./OptionRow";
import { SwapTutorial } from "./SwapTutorial";

const SEEN_KEY = "brixell.manualSwap.tutorialSeen";

/** Colors without an ACE or AMS: the print stops and the person swaps the spool. The first time, it explains how. */
export function ManualSwapToggle() {
  const { state, actions } = useSlicer();
  const [teaching, setTeaching] = useState(false);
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
    <>
      <OptionRow
        label={m.toggle}
        hint={m.toggleHint}
        checked={state.manualSwap}
        onCheckedChange={toggle}
        more={
          <Button variant="link" size="xs" className="mt-2 h-auto px-0 py-1" onClick={() => setTeaching(true)}>
            {m.learn}
          </Button>
        }
      />
      <SwapTutorial open={teaching} onClose={close} />
    </>
  );
}
