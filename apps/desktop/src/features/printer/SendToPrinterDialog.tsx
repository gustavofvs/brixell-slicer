import { AlertTriangle, ExternalLink, Loader2, LogIn, Pause, Play, Printer, RefreshCw, Send, Square, Tag } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { asAppError } from "../slicer/api";
import type { AppError } from "../slicer/types";
import {
  cloudApi,
  DEFAULT_PRINT_OPTIONS,
  LAST_PRINTER_KEY,
  PRINT_OPTIONS_KEY,
  type CloudJob,
  type CloudPrinter,
  type CloudStatus,
  type JobControl,
  type PrinterDetail,
  type PrintOptions,
} from "./cloudApi";
import { buildMapping, jobName, loadedSlots, materialOf, rgbCss, suggestSlots, usedFilaments } from "./mapping";
import { formatGrams, loadSpoolInventory } from "./workbench/filamentTracker";

const JOB_POLL_MS = 10_000;

function loadPrintOptions(): PrintOptions {
  try {
    const raw = localStorage.getItem(PRINT_OPTIONS_KEY);
    if (!raw) return DEFAULT_PRINT_OPTIONS;
    const parsed = JSON.parse(raw) as Partial<PrintOptions>;
    return {
      autoLeveling: !!parsed.autoLeveling,
      timelapse: !!parsed.timelapse,
      vibrationCompensation: !!parsed.vibrationCompensation,
      flowCalibration: !!parsed.flowCalibration,
    };
  } catch {
    return DEFAULT_PRINT_OPTIONS;
  }
}

function savePrintOptions(options: PrintOptions) {
  try {
    localStorage.setItem(PRINT_OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Storage blocked: keep options for this dialog session only.
  }
}

export interface SendToPrinterProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** G-code of the slice to send (the last slice when undefined). */
  gcode?: string;
  gramsPerFilament: number[];
  /** Filament profile of each plate slot, to guess the ACE slot. */
  plateMaterials: string[];
  objectNames: string[];
  stale: boolean;
  /** Heights (mm) where the print pauses, set on the preview. */
  pauses: number[];
  /** Printer profile, for its pause command. */
  machine?: string;
  /** Jumps to the live printer workbench from the dialog. */
  onOpenWorkbench?: () => void;
}

export function errorText(e: AppError): string {
  if (e.code === "cloudInvalid") return problemText(e.detail);
  if (e.code === "cloudRefused") return refusedText(e.detail);
  const known = (t.printer.errors as unknown as Record<string, unknown>)[e.code];
  return typeof known === "string" ? known : t.printer.errors.generic;
}

/** `key` or `key:number` from the Rust side (brixell_anycubic_cloud::Problem::key). */
export function problemText(detail: string): string {
  const [key = "", num] = detail.split(":");
  const n = Number(num);
  const p = t.printer.problems;
  switch (key) {
    case "offline":
      return p.offline;
    case "busy":
      return p.busy;
    case "noAce":
      return p.noAce;
    case "slotCount":
      return p.slotCount;
    case "filamentTwice":
      return p.filamentTwice(n);
    case "noSuchSlot":
      return p.noSuchSlot(n);
    case "emptySlot":
      return p.emptySlot(n);
    case "emptyFile":
      return p.emptyFile;
    case "fileTooBig":
      return p.fileTooBig;
    case "fileNotRead":
      return p.fileNotRead;
    case "cameraUnavailable":
      return p.cameraUnavailable;
    default:
      return t.printer.errors.cloudInvalid;
  }
}

/** The cloud answers in English: known answers get our text, others are quoted. */
export function refusedText(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("no slicer found") || m.includes("no file found")) return t.printer.problems.fileNotRead;
  if (m.includes("storage") || m.includes("space")) return t.printer.problems.noSpace;
  if (m.includes("busy") || m.includes("printing")) return t.printer.problems.busy;
  if (m.includes("offline")) return t.printer.problems.offline;
  return message.trim() === "" ? t.printer.errors.cloudRefused : t.printer.errors.cloudRefusedWith(message.trim());
}

type Phase = { kind: "checking" } | { kind: "signedOut"; waiting: boolean } | { kind: "ready"; status: CloudStatus };

export function SendToPrinterDialog(props: SendToPrinterProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <Body {...props} />}
    </Dialog>
  );
}

function Body(props: SendToPrinterProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  const [error, setError] = useState<string | null>(null);

  const check = useCallback(() => {
    void cloudApi.status().then(
      (status) => {
        setError(null);
        setPhase(status.signedIn ? { kind: "ready", status } : { kind: "signedOut", waiting: false });
      },
      (e: unknown) => {
        setError(errorText(asAppError(e)));
        setPhase({ kind: "signedOut", waiting: false });
      },
    );
  }, []);

  useEffect(() => {
    check();
    let un: (() => void) | undefined;
    let alive = true;
    void cloudApi
      .onLogin((ok) => {
        if (ok) check();
        else setError(t.printer.errors.cloudKeychain);
      })
      .then((f) => {
        if (alive) un = f;
        else f();
      });
    return () => {
      alive = false;
      un?.();
    };
  }, [check]);

  const signIn = async () => {
    setError(null);
    setPhase({ kind: "signedOut", waiting: true });
    try {
      await cloudApi.login();
    } catch (e) {
      setError(errorText(asAppError(e)));
      setPhase({ kind: "signedOut", waiting: false });
    }
  };

  const signOut = async () => {
    await cloudApi.logout().catch(() => undefined);
    setPhase({ kind: "signedOut", waiting: false });
  };

  return (
    <DialogContent className="max-w-xl gap-4 p-6" closeLabel={t.printer.close}>
      <div className="flex items-start gap-3 pr-8">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <Printer className="size-5" />
        </span>
        <div className="min-w-0">
          <DialogTitle>{t.printer.title}</DialogTitle>
          <DialogDescription>{t.printer.subtitle}</DialogDescription>
        </div>
      </div>

      {phase.kind === "checking" && <Busy label={t.printer.checking} />}

      {phase.kind === "signedOut" && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4">
          <p className="font-medium">{t.printer.signedOutTitle}</p>
          <p className="text-sm text-muted-foreground">{t.printer.signedOutBody}</p>
          {phase.waiting ? (
            <Busy label={t.printer.waitingLogin} />
          ) : (
            <Button className="self-start" onClick={() => void signIn()}>
              <LogIn />
              {t.printer.signIn}
            </Button>
          )}
        </div>
      )}

      {phase.kind === "ready" && <Ready {...props} status={phase.status} onSignOut={() => void signOut()} onExpired={() => void check()} />}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </DialogContent>
  );
}

function Busy({ label }: { label: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
      <Loader2 className="size-4 animate-spin text-primary" />
      {label}
    </p>
  );
}

function Ready(props: SendToPrinterProps & { status: CloudStatus; onSignOut: () => void; onExpired: () => void }) {
  const { status, onSignOut, onExpired } = props;
  const [printers, setPrinters] = useState<CloudPrinter[] | null>(null);
  const [printerId, setPrinterId] = useState<number | null>(null);
  const [loaded, setDetail] = useState<PrinterDetail | null>(null);
  const [chosen, setChosen] = useState<Record<number, number>>({});
  const [job, setJob] = useState<CloudJob | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<PrintOptions>(loadPrintOptions);
  const [sentOnce, setSentOnce] = useState(false);

  const toggleOption = (key: keyof PrintOptions, value: boolean) => {
    setOptions((prev) => {
      const next = { ...prev, [key]: value };
      savePrintOptions(next);
      return next;
    });
  };

  const fail = useCallback(
    (e: unknown) => {
      const err = asAppError(e);
      if (err.code === "cloudExpired" || err.code === "cloudNoToken") onExpired();
      else setError(errorText(err));
    },
    [onExpired],
  );

  useEffect(() => {
    void cloudApi.printers().then((list) => {
      setError(null);
      setPrinters(list);
      const last = Number(localStorage.getItem(LAST_PRINTER_KEY));
      const pick = list.find((p) => p.id === last) ?? list.find((p) => p.online) ?? list[0];
      setPrinterId((cur) => cur ?? pick?.id ?? null);
    }, fail);
  }, [fail]);

  const used = useMemo(() => usedFilaments(props.gramsPerFilament), [props.gramsPerFilament]);
  const plateMaterials = useMemo(() => props.plateMaterials.map(materialOf), [props.plateMaterials]);

  const loadDetail = useCallback(
    (id: number) =>
      Promise.all([cloudApi.printerDetail(id), cloudApi.job(id)]).then(([d, j]) => {
        setError(null);
        setDetail(d);
        setJob(j);
        setChosen(suggestSlots(used, loadedSlots(d), plateMaterials));
      }, fail),
    [fail, used, plateMaterials],
  );

  useEffect(() => {
    if (printerId === null) return;
    localStorage.setItem(LAST_PRINTER_KEY, String(printerId));
    void loadDetail(printerId);
  }, [printerId, loadDetail]);

  // Detail of another printer, still on screen while the new one loads, is not shown.
  const detail = loaded && loaded.printer.id === printerId ? loaded : null;
  const shownJob = job && job.printerId === printerId ? job : null;
  const jobState = shownJob?.state;
  const running = jobState === "printing" || jobState === "paused" || jobState === "preparing";

  // Busy with no job we can follow (started on the screen or the phone): check again until it is free.
  const busyNoJob = !!detail && detail.printer.busy && !running;
  useEffect(() => {
    if (printerId === null || !busyNoJob) return;
    const timer = setInterval(() => void loadDetail(printerId), JOB_POLL_MS);
    return () => clearInterval(timer);
  }, [printerId, busyNoJob, loadDetail]);

  // Follow the job while it runs.
  useEffect(() => {
    if (printerId === null || !running) return;
    const timer = setInterval(() => {
      void cloudApi.job(printerId).then(setJob, () => undefined);
    }, JOB_POLL_MS);
    return () => clearInterval(timer);
  }, [printerId, running]);

  const slots = detail ? loadedSlots(detail) : [];
  const spools = useMemo(() => (printerId !== null && detail ? loadSpoolInventory(printerId) : {}), [printerId, detail]);
  const lowSlotWarnings = useMemo(() => {
    if (!detail || used.length === 0) return [];
    const warnings: { slotIndex: number; remaining: number; needed: number }[] = [];
    for (const { filament, grams } of used) {
      const slotIndex = chosen[filament];
      if (slotIndex === undefined) continue;
      const tracked = spools[String(slotIndex)];
      if (tracked && tracked.remainingGrams < grams) {
        warnings.push({ slotIndex, remaining: tracked.remainingGrams, needed: grams });
      }
    }
    return warnings;
  }, [detail, used, chosen, spools]);
  const hasAce = (detail?.ace.length ?? 0) > 0;
  const mapping = hasAce ? buildMapping(used, slots, chosen) : [];
  const printer = printers?.find((p) => p.id === printerId) ?? null;
  // Busy when the cloud says so or a job is still running: Anycubic Slicer Next blocks the send then too.
  const busyNow = !!detail && (detail.printer.busy || running);
  const canSend = !!detail && detail.printer.online && !busyNow && mapping !== null && !props.stale && !sending;

  const send = async () => {
    if (!canSend || printerId === null || mapping === null) return;
    setSending(true);
    setError(null);
    const effectiveOptions: PrintOptions = {
      autoLeveling: options.autoLeveling && detail?.features.autoLeveling !== false,
      timelapse: options.timelapse && detail?.features.timelapse !== false,
      vibrationCompensation: options.vibrationCompensation && detail?.features.vibrationCompensation !== false,
      flowCalibration: options.flowCalibration && detail?.features.flowCalibration !== false,
    };
    try {
      await cloudApi.sendPrint({
        printerId,
        gcode: props.gcode,
        fileName: jobName(props.objectNames),
        filaments: hasAce ? used.length : 0,
        mapping,
        pauses: props.pauses,
        machine: props.machine,
        options: effectiveOptions,
      });
      setSentOnce(true);
      toast.success(t.printer.sentToast);
      await loadDetail(printerId);
    } catch (e) {
      fail(e);
    } finally {
      setSending(false);
    }
  };

  const control = async (c: JobControl) => {
    if (!shownJob || printerId === null) return;
    setConfirmStop(false);
    try {
      await cloudApi.control(printerId, shownJob.projectId, c);
      setJob(await cloudApi.job(printerId));
    } catch (e) {
      fail(e);
    }
  };

  const who = status.user?.nickname ?? status.user?.email ?? "";
  const active = running ? shownJob : null;

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">{who && t.printer.signedAs(who)}</span>
        <Button variant="ghost" size="sm" onClick={onSignOut}>
          {t.printer.signOut}
        </Button>
      </div>

      {printers === null && !error && <Busy label={t.printer.loadingPrinters} />}
      {printers?.length === 0 && <p className="text-sm text-muted-foreground">{t.printer.noPrinters}</p>}

      {printers && printers.length > 0 && (
        <RadioGroup value={printerId === null ? undefined : String(printerId)} onValueChange={(v) => setPrinterId(Number(v))}>
          {printers.map((p) => (
            <RadioCard key={p.id} value={String(p.id)} className="flex-row items-center gap-3 py-2.5">
              <RadioDot />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{p.model}</span>
              </span>
              <StatusPill printer={p} />
            </RadioCard>
          ))}
        </RadioGroup>
      )}

      {printer && !detail && !error && <Busy label={t.printer.loadingPrinters} />}

      {active && (
        <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4" aria-live="polite">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">{t.printer.jobTitle}</p>
            <span className="text-xs text-muted-foreground">{t.printer.jobState[active.state]}</span>
          </div>
          <p className="truncate text-sm">{active.name}</p>
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={active.progress} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${active.progress}%` }} />
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums">{active.progress}%</span>
            {active.remainingMinutes !== null && <span>{t.printer.remaining(active.remainingMinutes)}</span>}
          </div>
          {confirmStop ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">{t.printer.stopConfirm}</span>
              <Button size="sm" variant="destructive" onClick={() => void control("stop")}>
                {t.printer.stopYes}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmStop(false)}>
                {t.printer.keep}
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              {active.state === "paused" ? (
                <Button size="sm" variant="outline" onClick={() => void control("resume")}>
                  <Play />
                  {t.printer.resume}
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={active.state !== "printing"} onClick={() => void control("pause")}>
                  <Pause />
                  {t.printer.pause}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => setConfirmStop(true)}>
                <Square />
                {t.printer.stop}
              </Button>
            </div>
          )}
        </section>
      )}

      {detail && hasAce && !active && (
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">{t.printer.chooseSlots}</p>
            <Button variant="ghost" size="sm" onClick={() => printerId !== null && void loadDetail(printerId)}>
              <RefreshCw />
              {t.printer.refresh}
            </Button>
          </div>
          {slots.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.printer.noLoadedSlots}</p>
          ) : (
            used.map(({ filament, grams }) => (
              <div key={filament} className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate text-sm">{t.printer.filamentN(filament + 1, `${grams.toFixed(1)} g`)}</span>
                <Select
                  value={chosen[filament] === undefined ? undefined : String(chosen[filament])}
                  onValueChange={(v) => setChosen((c) => ({ ...c, [filament]: Number(v) }))}
                >
                  <SelectTrigger size="sm" className="w-48">
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {slots.map((s) => {
                      const tracked = spools[String(s.index)];
                      return (
                        <SelectItem key={s.index} value={String(s.index)}>
                          <span className="size-3 shrink-0 rounded-full border border-border" style={{ background: rgbCss(s.color) }} aria-hidden="true" />
                          {t.printer.slotN(s.index + 1, s.material)}
                          {tracked && (
                            <span className="font-mono text-2xs text-muted-foreground tabular-nums">
                              · {formatGrams(tracked.remainingGrams)}
                            </span>
                          )}
                          {s.rfid && <Tag className="size-3 text-muted-foreground" aria-label={t.printer.rfid} />}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            ))
          )}
          {slots.length > 0 && mapping === null && <p className="text-xs text-destructive">{t.printer.duplicateSlot}</p>}
          {lowSlotWarnings.map((w) => (
            <p key={w.slotIndex} role="status" className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/8 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="size-3.5 shrink-0" />
              {t.printer.lowFilamentWarning(w.slotIndex + 1, formatGrams(w.remaining), `${w.needed.toFixed(1)} g`)}
            </p>
          ))}
        </section>
      )}

      {detail && !active && (
        <section className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-3.5">
          <p className="text-sm font-medium">{t.printer.options.title}</p>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 max-[520px]:grid-cols-1">
            {(
              [
                ["autoLeveling", t.printer.options.autoLeveling, t.printer.options.autoLevelingHint],
                ["timelapse", t.printer.options.timelapse, t.printer.options.timelapseHint],
                ["vibrationCompensation", t.printer.options.vibrationCompensation, t.printer.options.vibrationCompensationHint],
                ["flowCalibration", t.printer.options.flowCalibration, t.printer.options.flowCalibrationHint],
              ] as const
            ).map(([key, label, hint]) => {
              const supported = detail.features[key] !== false;
              const id = `print-opt-${key}`;
              return (
                <div key={key} className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0">
                    <label htmlFor={id} className={`block text-xs font-medium ${supported ? "" : "text-muted-foreground"}`}>
                      {label}
                    </label>
                    <p className="text-2xs leading-tight text-muted-foreground">{supported ? hint : t.printer.options.unsupported}</p>
                  </div>
                  <Switch
                    id={id}
                    checked={supported && options[key]}
                    disabled={!supported}
                    onCheckedChange={(checked) => toggleOption(key, checked)}
                  />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {detail && busyNow && (
        <p role="status" className="rounded-xl bg-warning/10 px-3 py-2 text-sm">
          {t.printer.busyBlock(detail.printer.name)}
        </p>
      )}
      {detail && !detail.printer.online && (
        <p role="status" className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">
          {t.printer.offlineBlock(detail.printer.name)}
        </p>
      )}
      {props.stale && <p className="text-sm text-warning">{t.printer.stale}</p>}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {active && props.onOpenWorkbench && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              props.onOpenChange(false);
              props.onOpenWorkbench?.();
            }}
          >
            <ExternalLink />
            {t.printer.openWorkbench}
          </Button>
        </div>
      )}

      {!active && (
        <div className="flex items-center justify-end gap-2">
          {sentOnce && props.onOpenWorkbench && (
            <Button
              variant="outline"
              onClick={() => {
                props.onOpenChange(false);
                props.onOpenWorkbench?.();
              }}
            >
              <ExternalLink />
              {t.printer.openWorkbench}
            </Button>
          )}
          <Button disabled={!canSend} onClick={() => void send()}>
            {sending ? <Loader2 className="animate-spin" /> : <Send />}
            {sending ? t.printer.sending : t.printer.sendNow}
          </Button>
        </div>
      )}
    </div>
  );
}

function StatusPill({ printer }: { printer: CloudPrinter }) {
  const [label, tone] = !printer.online
    ? [t.printer.offline, "bg-muted text-muted-foreground"]
    : printer.busy
      ? [t.printer.busy, "bg-amber-500/15 text-amber-700 dark:text-amber-300"]
      : [t.printer.online, "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"];
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}
