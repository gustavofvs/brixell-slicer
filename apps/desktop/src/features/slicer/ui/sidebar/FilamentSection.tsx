import { CircleAlert, CircleCheck, Ellipsis, Info, LoaderCircle, Minus, Plus, RefreshCw } from "@/components/icons";
import { RadioGroup as RadioPrimitive } from "radix-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { readableOn } from "@/lib/color";
import { getLocale } from "@/lib/locale";
import { slotsFromAce, useAceSync, type SyncState } from "../../../printer/aceSync";
import { useAccounts } from "../../../accounts/AccountsContext";
import { cloudApi, type PrinterDetail } from "../../../printer/cloudApi";
import { printerApi } from "../../../printer/printerApi";
import { useLastGlance } from "../../../printer/usePrinterGlance";
import { isOtherModel } from "../../../printer/mapping";
import { errorText } from "../../../printer/cloudErrorText";
import { nozzleOf, nozzleRefuses, twoNozzles } from "../../nozzles";
import { useSlicer } from "../../SlicerContext";
import { openCalibration, useRuns, waitingRuns } from "../../calibrationRuns";
import { MAX_SLOTS, severalFilaments, type AceSlot } from "../../state";
import { BrixTowerToggle, ColorBlocksToggle } from "../ColorBlocksToggle";
import { FlushDialog } from "../FlushDialog";
import { ManualSwapToggle } from "../ManualSwapToggle";
import { useShell } from "../ShellContext";

/** The printer's spools, as last read, when the plate is set for others; null when they match. */
export function useOtherSpools(): AceSlot[] | null {
  const { state, printers } = useSlicer();
  const seen = useLastGlance()?.detail ?? null;
  const models = useMemo(() => printers.map((p) => p.model), [printers]);
  const machine = state.setup?.machine;
  if (!state.setup || !machine?.multiMaterial || state.manualSwap || !(machine.cloud || machine.gcode3mf)) return null;
  if (!seen?.printer.online || isOtherModel(seen.printer.model, machine.model, models)) return null;
  const loaded = slotsFromAce(seen, state.setup.filaments, state.slots, state.setup.defaultFilament);
  const mine = state.slots.map(({ filament, color, nozzle }) => ({ filament, color, ...(nozzle === undefined ? {} : { nozzle }) }));
  return loaded.length > 0 && JSON.stringify(loaded) !== JSON.stringify(mine) ? loaded : null;
}

/**
 * The spools of the ACE, laid out as Anycubic Slicer Next's Filament panel:
 * a toolbar (add, remove, sync with the printer, flushing volumes) and one
 * row per slot with its color, profile and a menu.
 */
export function FilamentSection() {
  const { state, dispatch } = useSlicer();
  const toRead = waitingRuns(useRuns())[0];
  const [flushing, setFlushing] = useState(false);
  const { setup, slots: current } = state;
  const apply = useCallback(
    (detail: PrinterDetail) => {
      if (!setup) return;
      dispatch({ type: "syncSlots", slots: slotsFromAce(detail, setup.filaments, current, setup.defaultFilament) });
    },
    [dispatch, setup, current],
  );
  const sync = useAceSync(apply, state.setup?.machine.gcode3mf);

  const loaded = useOtherSpools();

  if (!state.setup) return null;
  const multi = severalFilaments(state);
  // Purge volumes and the spools read from the printer belong to an ACE or AMS.
  const changer = state.setup.machine.multiMaterial && !state.manualSwap;
  const slots = multi ? state.slots : state.slots.slice(0, 1);
  const f = t.filamentPanel;
  return (
    <section data-lesson="filaments" aria-label={t.sidebar.filaments} className="px-4 pt-3 pb-5">
      {(multi || changer) && (
        <div className="mb-2 flex min-h-8 items-center gap-1">
          <span className="mr-auto line-clamp-2 min-w-0 text-xs leading-tight text-muted-foreground">
            {[multi && f.count(state.slots.length), changer && state.setup.machine.changer].filter(Boolean).join(" · ")}
          </span>
          {changer && (
            <Hint label={f.flushing}>
              <Button variant="secondary" size="xs" aria-label={f.flushing} className="h-6 shrink-0 rounded-full px-2 text-[11px]" onClick={() => setFlushing(true)}>
                {f.flushingShort}
              </Button>
            </Hint>
          )}
          {multi && (
            <>
              <Hint label={f.add}>
                <Button variant="ghost" size="icon-sm" aria-label={f.add} disabled={state.slots.length >= MAX_SLOTS} onClick={() => dispatch({ type: "addSlot" })}>
                  <Plus />
                </Button>
              </Hint>
              <Hint label={f.removeLast}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={f.removeLast}
                  disabled={state.slots.length <= 1}
                  onClick={() => dispatch({ type: "removeSlot", slot: state.slots.length - 1 })}
                >
                  <Minus />
                </Button>
              </Hint>
              {changer && (state.setup.machine.cloud || state.setup.machine.gcode3mf) && (
                <Hint label={f.sync}>
                  <Button variant="ghost" size="icon-sm" aria-label={f.sync} disabled={sync.state.status === "working"} onClick={() => void sync.run()}>
                    <RefreshCw className={sync.state.status === "working" ? "animate-spin" : undefined} />
                  </Button>
                </Hint>
              )}
            </>
          )}
        </div>
      )}
      {changer && state.setup.machine.cloud && <SyncStatus state={sync.state} onRetry={() => void sync.run()} />}
      {loaded && sync.state.status !== "working" && (
        <div role="status" className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-foreground/[0.045] py-1.5 pr-1.5 pl-3 text-xs">
          <span className="min-w-40 flex-1">{f.otherSpools}</span>
          <Button variant="secondary" size="xs" className="shrink-0 rounded-full" onClick={() => dispatch({ type: "syncSlots", slots: loaded })}>
            {f.useSpools}
          </Button>
        </div>
      )}
      <ul className="flex flex-col gap-1.5">
        {slots.map((slot, i) => (
          <SlotRow key={i} index={i} slot={slot} canRemove={multi && state.slots.length > 1} canCopy={multi && state.slots.length < MAX_SLOTS} />
        ))}
      </ul>
      {twoNozzles(state.setup.machine) && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-pretty text-muted-foreground">
          <Info aria-hidden="true" className="mt-px size-3.5 shrink-0" />
          {t.sidebar.mainNozzle}
        </p>
      )}
      <div className="mt-4 divide-y divide-border rounded-[20px] bg-foreground/[0.045]">
        {multi && state.slots.length > 1 && <ColorBlocksToggle />}
        {changer && state.slots.length > 1 && <BrixTowerToggle />}
        <ManualSwapToggle />
      </div>
      <Button variant="secondary" size="sm" className="mt-3 w-full" onClick={() => openCalibration(toRead && { run: toRead.id })}>
        {toRead ? t.calibration.openWaiting : t.calibration.open}
      </Button>
      <FlushDialog open={flushing} onClose={() => setFlushing(false)} />
    </section>
  );
}

function SlotRow({ index: i, slot, canRemove, canCopy }: { index: number; slot: AceSlot; canRemove: boolean; canCopy: boolean }) {
  const { state, dispatch } = useSlicer();
  const shell = useShell();
  const colorRef = useRef<HTMLInputElement>(null);
  const { setup } = state;
  const filaments = setup?.filaments ?? [];
  const f = t.filamentPanel;
  const name = t.sidebar.slot(i + 1);
  // Said once, on the first spool of that filament.
  const tuned = state.slots.findIndex((s) => s.filament === slot.filament) === i ? state.tuning[slot.filament] : undefined;
  const nozzle = tuned?.nozzle_temperature;
  const editProfile = () => shell.openProfiles({ kind: "filament", name: slot.filament, slot: i });

  return (
    <li>
      <div className="flex items-center gap-2">
        {/* Native color picker: the OS one is the best there is, no library needed. */}
        <Hint label={`${t.sidebar.color} · ${name}`}>
          <label
            className="relative flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold shadow-card ring-1 ring-border-strong transition-transform duration-150 ring-inset focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring hover:scale-105 active:scale-95"
            style={{ background: slot.color, color: readableOn(slot.color) }}
          >
            {i + 1}
            <input
              ref={colorRef}
              type="color"
              aria-label={`${t.sidebar.color} · ${name}`}
              value={slot.color}
              onChange={(e) => dispatch({ type: "setSlot", slot: i, patch: { color: e.target.value } })}
              className="absolute inset-0 cursor-default opacity-0"
            />
          </label>
        </Hint>
        <Select value={slot.filament} onValueChange={(v) => dispatch({ type: "setSlot", slot: i, patch: { filament: v } })}>
          <SelectTrigger aria-label={`${t.object.filament} · ${name}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {filaments.map((fl) => (
              <SelectItem key={fl.name} value={fl.name}>
                {fl.name.replace(/ @.*$/, "")}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DropdownMenu>
          <Hint label={f.menu(i + 1)}>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="shrink-0" aria-label={f.menu(i + 1)}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
          </Hint>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={editProfile}>
              {t.profiles.editFilament}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => colorRef.current?.click()}>
              {f.changeColor}
            </DropdownMenuItem>
            {canCopy && (
              <DropdownMenuItem onSelect={() => dispatch({ type: "addSlot", copy: i })}>
                {f.duplicate}
              </DropdownMenuItem>
            )}
            {canRemove && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive" onSelect={() => dispatch({ type: "removeSlot", slot: i })}>
                  {f.remove}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {setup && !state.manualSwap && twoNozzles(setup.machine) && (
        <RadioPrimitive.Root
          orientation="horizontal"
          aria-label={f.nozzleFor(i + 1)}
          value={String(nozzleOf(state, i))}
          onValueChange={(v) => dispatch({ type: "setSlot", slot: i, patch: { nozzle: Number(v) } })}
          className="mt-1 ml-10 flex w-fit items-center gap-0.5 rounded-full bg-foreground/[0.05] p-0.5 text-xs"
        >
          {[0, 1].map((n) => {
            const refused = nozzleRefuses(setup, slot.filament, n);
            const item = (
              <RadioPrimitive.Item
                key={n}
                value={String(n)}
                aria-label={t.bambu.nozzle[1 - n]}
                disabled={refused}
                className="rounded-full px-2.5 py-0.5 text-muted-foreground transition-[background-color,color,transform] duration-150 outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40 data-[state=checked]:bg-background data-[state=checked]:text-foreground data-[state=checked]:shadow-card"
              >
                {t.bambu.nozzleShort[1 - n]}
              </RadioPrimitive.Item>
            );
            // A disabled button hears no pointer: the reason hangs on a wrapper.
            return refused ? (
              <Hint key={n} label={f.nozzleRefuses}>
                <span className="cursor-default">{item}</span>
              </Hint>
            ) : (
              item
            );
          })}
        </RadioPrimitive.Root>
      )}
      {tuned && (
        <p className="mt-1 flex items-center gap-1 pl-10 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">{t.guide.tuned.text(nozzle === undefined ? null : `${nozzle} °C`)}</span>
          <Button variant="link" size="xs" className="h-auto shrink-0 px-0" onClick={() => dispatch({ type: "clearTuning", filament: slot.filament })}>
            {t.guide.tuned.undo}
          </Button>
        </p>
      )}
    </li>
  );
}

/** One line under the toolbar: whether the printer answered and what came from it. */
function SyncStatus({ state, onRetry }: { state: SyncState; onRetry: () => void }) {
  const f = t.filamentPanel;
  const { setLinking } = useAccounts();
  // A Bambu Lab is linked over the network; there is no account to enter.
  const bambu = !!useSlicer().state.setup?.machine.gcode3mf;
  const [waitingLogin, setWaitingLogin] = useState(false);

  useEffect(() => {
    if (!waitingLogin) return;
    let stop: (() => void) | undefined;
    void printerApi
      .onLogin((ok) => {
        setWaitingLogin(false);
        if (ok) onRetry();
      })
      .then((u) => (stop = u));
    return () => stop?.();
  }, [waitingLogin, onRetry]);

  const line = (icon: React.ReactNode, text: string, tone: "ok" | "warn" | "muted", action?: React.ReactNode) => (
    <div
      role="status"
      className={`mb-2 flex items-start gap-2 rounded-lg px-2 py-1.5 text-xs ${tone === "ok" ? "bg-success/10 text-foreground" : tone === "warn" ? "bg-warning/10 text-foreground" : "text-muted-foreground"}`}
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">{text}</span>
      {action}
    </div>
  );
  const warn = <CircleAlert className="size-3.5 text-warning" />;

  switch (state.status) {
    case "idle":
      return null;
    case "working":
      return line(<LoaderCircle className="size-3.5 animate-spin" />, f.checking, "muted");
    case "done": {
      const time = state.at.toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" });
      const text = state.printer.online ? f.synced(state.printer.name, state.loaded, state.slots, time) : f.syncedOffline(state.printer.name, time);
      return line(<CircleCheck className="size-3.5 text-success" />, text, state.printer.online ? "ok" : "warn");
    }
    case "signedOut":
      return line(
        warn,
        waitingLogin && !bambu ? t.printer.waitingLogin : f.signedOut,
        "warn",
        (!waitingLogin || bambu) && (
          <Button
            variant="link"
            size="xs"
            className="h-auto shrink-0"
            onClick={() => {
              setWaitingLogin(true);
              if (bambu) setLinking(true);
              else void cloudApi.login().catch(() => setWaitingLogin(false));
            }}
          >
            {bambu ? t.printer.workbench.openBambu : f.signIn}
          </Button>
        ),
      );
    case "noPrinter":
      return line(warn, t.printer.noPrinters, "warn");
    case "noAce":
      return line(warn, f.noAce(state.printer.name), "warn");
    case "error":
      return line(
        warn,
        errorText(state.error),
        "warn",
        <Button variant="link" size="xs" className="h-auto shrink-0" onClick={onRetry}>
          {f.retry}
        </Button>,
      );
  }
}
