import { useId } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n";
import { usePlateSetupOffered } from "@/lib/plateSetupPrefs";
import { plateRef, plateTitle } from "../../plateNames";
import { useSlicer } from "../../SlicerContext";
import { allSetups, hasOwnSetup, sameSetup, setupOf, sharedSetup } from "../../state";

/**
 * Which plates the print settings below are for: all of them, or only the open
 * one. With the feature off it stays on the plates that already have their own,
 * so nobody prints with settings they can't see.
 */
export function PlateSetup() {
  const { state, dispatch } = useSlicer();
  const offered = usePlateSetupOffered();
  const hint = useId();
  const own = hasOwnSetup(state);
  if (!own && (!offered || state.plates.length < 2)) return null;

  const x = t.plateSetup;
  const setups = allSetups(state);
  const n = plateRef(state.plateNames, state.plate);
  const tell = (text: string) => toast(text, { action: { label: t.toolbar.undo, onClick: () => dispatch({ type: "undo" }) } });
  const choose = (scope: string) => {
    if (scope === "own") return dispatch({ type: "ownSetup" });
    const lost = !sameSetup(setupOf(state, state.plate), sharedSetup(state));
    dispatch({ type: "shareSetup" });
    if (lost) tell(x.shared(n));
  };
  const copy = (from: number) => {
    dispatch({ type: "ownSetup", from });
    tell(x.copied(plateRef(state.plateNames, from), n));
  };

  return (
    <div className="mb-4 flex flex-col gap-1.5">
      <Tabs value={own ? "own" : "all"} onValueChange={choose}>
        <TabsList aria-label={x.label} aria-describedby={hint} className="grid w-full grid-cols-2">
          <TabsTrigger value="all">{x.all}</TabsTrigger>
          <TabsTrigger value="own">
            <span className="block max-w-28 truncate">{state.plateNames[state.plate] || x.only(n)}</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <p id={hint} className="px-0.5 text-xs text-pretty text-muted-foreground">
        {own ? x.onlyHint : x.allHint}
      </p>
      {state.plates.length > 1 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="link" size="xs" className="h-auto self-start px-0.5 py-1">
              {x.copy}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {setups.map((other, i) =>
              i === state.plate ? null : (
                <DropdownMenuItem key={i} onSelect={() => copy(i)}>
                  {plateTitle(state.plateNames, i)}
                  <span className="ml-auto pl-4 text-xs text-muted-foreground">{other ? x.own : x.project}</span>
                </DropdownMenuItem>
              ),
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
