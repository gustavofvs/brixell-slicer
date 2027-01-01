import { Hand, Loader2, Pause, Play, Square } from "@/components/icons";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n";
import { setHelp, useHelpSwitches } from "@/lib/helpPrefs";
import { formatDuration, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { asAppError } from "../slicer/api";
import { swapLoad } from "../slicer/swaps";
import { errorMessage } from "../slicer/errors";
import type { AppError, FilamentSwap, InAir } from "../slicer/types";
import { FloatingNotice } from "../slicer/ui/FloatingNotice";
import { printerPhoto } from "../slicer/ui/printerPhoto";
import { PrintChecks, type FilamentCheck } from "./PrintChecks";
import { errorText, problemText, refusedText } from "./cloudErrorText";

export { errorText, problemText, refusedText };
import {
    loadPrintOptions,
  cloudApi,
  pickPrinter,
  rememberPrinter,
  savePrintOptions,
  type CloudJob,
  type CloudPrinter,
  type CloudStatus,
  type JobControl,
  type PrinterDetail,
  type PrintOptions,
} from "./cloudApi";
import { printerApi } from "./printerApi";
import { bambuApi, useBambuPrinters } from "./bambuApi";
import { ModeGuideButton } from "./bambu/ModeGuide";
import { useAccounts } from "../accounts/AccountsContext";
import { sendPlate } from "./send/sendPlate";
import { FilamentPicker } from "./send/FilamentPicker";
import { buildMapping, feedsNozzle, isOtherModel, jobName, loadedSlots, materialOf, suggestSlots, usedFilaments } from "./mapping";
import { notePrint } from "../learn/prints";
import { bedApi, type BedCalibration } from "./workbench/bedApi";
import { settleJob, trackPrep, type PrepView } from "./prepStages";
import { formatGrams, loadSpoolInventory } from "./workbench/filamentTracker";

const BedCheckDialog = lazy(() => import("./workbench/BedCheckDialog").then((m) => ({ default: m.BedCheckDialog })));

const JOB_POLL_MS = 10_000;

export interface SendToPrinterProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Checks printer, filament and plate by itself, and starts when nothing is missing. */
  guided?: boolean;
  /** G-code of the slice to send (the last slice when undefined). */
  gcode?: string;
  gramsPerFilament: number[];
  /** Filament profile of each plate slot, to guess the ACE slot. */
  plateMaterials: string[];
  /** Color of each plate slot, to find the spool that matches. */
  plateColors?: string[];
  /** Nozzle each filament was sliced for, 0 the left one, on a printer with two. */
  plateNozzles?: number[];
  printSeconds?: number;
  /** Every filament change of the print, and the layers of its file, to follow them while it prints. */
  changes?: FilamentSwap[];
  fileLayers?: number;
  objectNames: string[];
  stale: boolean;
  /** Heights (mm) where the print pauses, set on the preview. */
  pauses: number[];
  /** Colors swapped by hand (no ACE or AMS): how many times it stops and the slot (from 1) to start with. */
  byHand?: { swaps: number; start: number };
  /** What printing without supports has to say about this slice. */
  inAir?: InAir;
  /** Printer profile, for its pause command. */
  machine?: string;
  /** Printer model the plate was sliced for, and every model the app knows. */
  model?: string;
  knownModels?: readonly string[];
  /** A plate for a Bambu Lab: it goes over the local network, with no account. */
  bambu?: boolean;
  /** Hands the plate to Bambu Lab's own program instead. */
  onBambuConnect?: () => void;
  /** Jumps to the live printer workbench from the dialog. */
  onOpenWorkbench?: () => void;
  /** A print somebody asked for, followed from the outside. */
  order?: PrintOrder;
}

export interface PrintOrder {
  /** What it is, for the person. */
  title: string;
  /** Its name on the printer. */
  name: string;
  /** The only printer it may go to. */
  printerId: number;
  /** Right before it goes; when this fails, nothing is sent. */
  before: (jobBefore: number | null) => Promise<void>;
  /** What it asks for and this printer does not have loaded; then no spool is picked for the person. */
  missing?: (detail: PrinterDetail) => string | null;
  sent: () => void;
  /** Whether it surely did not begin, so sending it again is safe. */
  failed: (error: AppError) => Promise<boolean>;
}

type Phase = { kind: "checking" } | { kind: "none" } | { kind: "signedOut"; waiting: boolean } | { kind: "ready"; status: CloudStatus };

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

  const { bambu = false } = props;
  const linked = useBambuPrinters();
  const accounts = useAccounts();

  const check = useCallback(() => {
    if (bambu) {
      void bambuApi.printers().then(
        (list) => {
          setError(null);
          setPhase(list.length > 0 ? { kind: "ready", status: { signedIn: true, user: null } } : { kind: "none" });
        },
        (e: unknown) => {
          setError(errorText(asAppError(e)));
          setPhase({ kind: "none" });
        },
      );
      return;
    }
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
  }, [bambu]);

  useEffect(() => {
    check();
    let un: (() => void) | undefined;
    let alive = true;
    if (bambu) return;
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
  }, [check, bambu, linked]);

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
    <DialogContent className={phase.kind === "ready" ? "max-w-[56rem]" : "max-w-xl"} closeLabel={t.printer.close}>
      <DialogHeader>
        <DialogTitle>{props.guided ? t.printer.guided.title : t.printer.title}</DialogTitle>
        <DialogDescription>{props.order ? props.order.title : props.guided ? t.printer.guided.subtitle : bambu ? t.bambu.send.subtitle : t.printer.subtitle}</DialogDescription>
      </DialogHeader>

      {phase.kind === "checking" && (
        <DialogBody className="pb-6">
          <Busy label={bambu ? t.printer.loadingPrinters : t.printer.checking} />
        </DialogBody>
      )}

      {phase.kind === "signedOut" && (
        <>
          <DialogBody className="flex flex-col gap-1">
            <p className="font-semibold">{t.printer.signedOutTitle}</p>
            <p className="text-sm text-pretty text-muted-foreground">{t.printer.signedOutBody}</p>
          </DialogBody>
          <DialogFooter>{phase.waiting ? <Busy label={t.printer.waitingLogin} /> : <Button onClick={() => void signIn()}>{t.printer.signIn}</Button>}</DialogFooter>
        </>
      )}

      {phase.kind === "none" && (
        <>
          <DialogBody className="flex flex-col gap-1">
            <p className="font-semibold">{t.bambu.send.none}</p>
            <p className="text-sm text-pretty text-muted-foreground">{t.bambu.send.noneBody}</p>
          </DialogBody>
          <DialogFooter>
            {props.onBambuConnect && (
              <Button variant="ghost" onClick={props.onBambuConnect}>
                {t.printer.bambuConnect}
              </Button>
            )}
            <Button onClick={() => accounts.setLinking(true)}>{t.printer.workbench.openBambu}</Button>
          </DialogFooter>
        </>
      )}

      {phase.kind === "ready" && <Ready {...props} status={phase.status} onSignOut={() => void signOut()} onExpired={() => void check()} />}

      {error && (
        <p role="alert" className="px-6 pb-6 text-sm text-destructive">
          {error}
        </p>
      )}
    </DialogContent>
  );
}

function Busy({ label }: { label: string }) {
  return <InlineLoader size="md" label={label} />;
}

function Ready(props: SendToPrinterProps & { status: CloudStatus; onSignOut: () => void; onExpired: () => void }) {
  const { status, onSignOut, onExpired, guided = false, bambu = false, order } = props;
  const only = order?.printerId;
  const linked = useBambuPrinters();
  /** How much of the file is on the printer, from 0 to 1; null outside a sending. */
  const [share, setShare] = useState<number | null>(null);
  const [printers, setPrinters] = useState<CloudPrinter[] | null>(null);
  const [printerId, setPrinterId] = useState<number | null>(null);
  const [loaded, setDetail] = useState<PrinterDetail | null>(null);
  /** The slots the person picked, for one printer; until then the app suggests them. */
  const [picked, setPicked] = useState<{ printerId: number; slots: Record<number, number> } | null>(null);
  const [job, setJob] = useState<CloudJob | null>(null);
  const [prep, setPrep] = useState<PrepView | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<PrintOptions>(loadPrintOptions);
  const [sentOnce, setSentOnce] = useState(false);
  const [willStay, setWillStay] = useState(false);
  const [bed, setBed] = useState<{ printerId: number; known: BedCalibration | null } | null>(null);
  const { bed: checkBed, filament: checkFilament } = useHelpSwitches();
  /** The plate dialog: before a print, or only to learn the empty plate. */
  const [bedDialog, setBedDialog] = useState<"print" | "learn" | null>(null);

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
    void (bambu ? bambuApi : cloudApi).printers().then((all) => {
      const list = only === undefined ? all : all.filter((p) => p.id === only);
      setError(null);
      setPrinters(list);
      const right = list.filter((p) => !isOtherModel(p.model, props.model, props.knownModels ?? []));
      const pick = pickPrinter(right.length > 0 ? right : list);
      setPrinterId((cur) => cur ?? pick?.id ?? null);
    }, fail);
  }, [fail, props.model, props.knownModels, bambu, linked, only]);

  const used = useMemo(() => usedFilaments(props.gramsPerFilament), [props.gramsPerFilament]);
  const plateMaterials = useMemo(() => props.plateMaterials.map(materialOf), [props.plateMaterials]);

  // The caller builds the list on every render; its words are what counts.
  const colorKey = (props.plateColors ?? []).join();
  const plateColors = useMemo(() => (colorKey ? colorKey.split(",") : []), [colorKey]);

  const loadDetail = useCallback(
    (id: number) =>
      Promise.all([printerApi.printerDetail(id), printerApi.job(id)]).then(([d, raw]) => {
        const j = settleJob(raw, d);
        setError(null);
        setDetail(d);
        setJob(j);
        setPrep(trackPrep(j, d, Date.now()));
      }, fail),
    [fail],
  );

  useEffect(() => {
    if (printerId === null) return;
    rememberPrinter(printerId);
    void loadDetail(printerId);
  }, [printerId, loadDetail]);

  const loadBed = useCallback((id: number) => {
    void bedApi.calibration(id).then(
      (known) => setBed({ printerId: id, known }),
      () => setBed({ printerId: id, known: null }),
    );
  }, []);
  useEffect(() => {
    if (printerId !== null) loadBed(printerId);
  }, [printerId, loadBed]);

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
      void Promise.all([printerApi.printerDetail(printerId), printerApi.job(printerId)]).then(
        ([d, raw]) => {
          const j = settleJob(raw, d);
          setDetail(d);
          setJob(j);
          setPrep(trackPrep(j, d, Date.now()));
        },
        () => undefined,
      );
    }, JOB_POLL_MS);
    return () => clearInterval(timer);
  }, [printerId, running]);

  const slots = useMemo(() => (detail ? loadedSlots(detail) : []), [detail]);
  const nozzleKey = props.plateNozzles?.join();
  const feeds = useMemo(() => feedsNozzle(detail?.ace ?? [], nozzleKey?.split(",").map(Number)), [detail, nozzleKey]);
  // Looking at the printer again keeps what the person picked, unless a spool of it is gone.
  const missing = detail ? (order?.missing?.(detail) ?? null) : null;
  const chosen = useMemo(() => {
    const own = picked?.printerId === printerId ? picked.slots : null;
    // The wrong color of somebody's order is the person's choice, never a guess.
    if (missing !== null) return own ?? {};
    return own && buildMapping(used, slots, own, [], feeds) ? own : suggestSlots(used, slots, plateMaterials, plateColors, feeds);
  }, [picked, printerId, used, slots, plateMaterials, plateColors, feeds, missing]);
  const spools = useMemo(() => (printerId !== null && detail ? loadSpoolInventory(printerId) : {}), [printerId, detail]);
  const lowSlotWarnings = useMemo(() => {
    if (!detail || !checkFilament || used.length === 0) return [];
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
  }, [detail, used, chosen, spools, checkFilament]);
  const readOnly = detail?.local?.control === "readOnly";
  /** A box that changes the filament by itself. */
  const hasBox = !!detail?.ace.some((b) => !b.external);
  // The spools outside a Bambu Lab are picked like the ones in the box, unless the person swaps them.
  const hasAce = !!detail && detail.ace.length > 0 && (hasBox || !props.byHand);
  const byHand = props.byHand;
  const load = swapLoad(byHand?.swaps ?? 0);
  // A connected ACE takes the filament from its own slots, so nothing would be left to swap by hand.
  const handReady = !byHand || (!hasAce && (byHand.swaps === 0 || willStay));
  const mapping = hasAce ? buildMapping(used, slots, chosen, plateMaterials, feeds) : [];
  const printer = printers?.find((p) => p.id === printerId) ?? null;
  // Busy when the cloud says so or a job is still running: Anycubic Slicer Next blocks the send then too.
  const busyNow = !!detail && (detail.printer.busy || running);
  // Another printer's G-code would drive this one off its bed.
  const wrongModel = !!printer && isOtherModel(printer.model, props.model, props.knownModels ?? []);
  const canSend = !!detail && !wrongModel && !readOnly && detail.printer.online && !busyNow && mapping !== null && handReady && !props.stale && !sending;

  const cameraKnowsBed = !bambu && bed?.printerId === printerId && bed.known !== null;
  const byCamera = cameraKnowsBed && checkBed;
  const filamentCheck: FilamentCheck = !checkFilament
    ? "off"
    : hasAce && (mapping === null || used.some(({ filament }) => chosen[filament] === undefined))
      ? "slots"
      : lowSlotWarnings.length > 0
        ? "low"
        : hasAce && used.every(({ filament }) => spools[String(chosen[filament])] !== undefined)
          ? "ok"
          : "unknown";
  // The camera's word is enough to start only when nothing else needs the person's eyes. Once per window.
  const ready = guided && canSend && byCamera && !sentOnce && (filamentCheck === "ok" || filamentCheck === "off");
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    setBedDialog("print");
  }, [ready]);

  const canLearnBed = !!detail && !detail.local && detail.features.camera !== false && detail.features.axisMove !== false;

  const send = async (approvedBy: "person" | "camera") => {
    setBedDialog(null);
    if (!canSend || !detail || printerId === null || mapping === null) return;
    setSending(true);
    setError(null);
    const quiet = bambu ? await bambuApi.onUpload((id, at) => id === printerId && setShare(at)).catch(() => undefined) : undefined;
    const jobBefore = job?.printerId === printerId ? job.projectId : null;
    const name = order?.name ?? jobName(props.objectNames);
    try {
      await order?.before(jobBefore);
    } catch (e) {
      // Not written down, not sent.
      quiet?.();
      setSending(false);
      setError(errorMessage(asAppError(e)));
      return;
    }
    try {
      await sendPlate(
        detail,
        {
          gcode: props.gcode,
          colors: plateColors,
          slots: props.plateMaterials.length,
          seconds: props.printSeconds ?? 0,
          layers: props.fileLayers ?? 0,
          changes: props.changes ?? [],
          pauses: props.pauses,
          machine: props.machine,
          byHand: !!byHand,
        },
        { name, mapping, bed: approvedBy, jobBefore, options },
      );
      setSentOnce(true);
      if (!order) notePrint(props.gcode, printerId, jobBefore);
      order?.sent();
      toast.success(bambu ? t.bambu.send.sent : t.printer.sentToast);
      await loadDetail(printerId);
    } catch (e) {
      const again = (await order?.failed(asAppError(e))) ?? true;
      // It may have begun: a second tap could print it twice.
      if (!again) setSentOnce(true);
      fail(e);
    } finally {
      quiet?.();
      setShare(null);
      setSending(false);
    }
  };

  const control = async (c: JobControl) => {
    if (!shownJob || printerId === null) return;
    setConfirmStop(false);
    try {
      await printerApi.control(printerId, shownJob.projectId, c);
      setJob(settleJob(await printerApi.job(printerId), detail));
    } catch (e) {
      fail(e);
    }
  };

  const who = status.user?.nickname ?? status.user?.email ?? "";
  const active = running ? shownJob : null;
  const photo = printerPhoto(printer?.model ?? props.model);
  const grams = used.reduce((sum, u) => sum + u.grams, 0);
  const facts = [
    props.printSeconds && [t.printer.printTime, formatDuration(props.printSeconds)],
    grams > 0 && [t.printer.weight, formatGrams(grams)],
    props.changes && props.changes.length > 0 && [t.colorChanges.short, formatNumber(props.changes.length)],
  ].filter((f): f is [string, string] => !!f);

  return (
    <>
      <DialogBody className="grid grid-cols-[minmax(0,17rem)_minmax(0,1fr)] items-start gap-4 pb-4 max-[760px]:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-4">
          {printers === null && !error && <Busy label={t.printer.loadingPrinters} />}
          {printers?.length === 0 && <p className="text-sm text-muted-foreground">{t.printer.noPrinters}</p>}
          {printer && (
            <section className="overflow-hidden rounded-3xl bg-foreground/[0.04]">
              <div className="stage relative flex h-40 items-center justify-center p-4 max-[760px]:h-28">
                {photo && <img src={photo.src} alt="" draggable={false} className="max-h-full object-contain drop-shadow-xl" />}
                <StatusPill className="absolute top-3 right-3 bg-popover!" printer={detail ? { ...printer, online: detail.printer.online, busy: busyNow } : printer} />
              </div>
              {printers?.length === 1 && (
                <div className="px-4 pt-3 pb-3.5">
                  <p className="truncate text-sm font-semibold">{printer.name}</p>
                  {printer.model !== printer.name && <p className="truncate text-xs text-muted-foreground">{printer.model}</p>}
                </div>
              )}
              {printers && printers.length > 1 && (
                <RadioGroup className="gap-1 p-2" value={printerId === null ? undefined : String(printerId)} onValueChange={(v) => setPrinterId(Number(v))}>
                  {printers.map((p) => (
                    <RadioCard key={p.id} value={String(p.id)} className="flex-row items-center gap-3 bg-transparent py-2">
                      <RadioDot />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{p.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{p.model}</span>
                      </span>
                    </RadioCard>
                  ))}
                </RadioGroup>
              )}
            </section>
          )}

          {!active && facts.length > 0 && (
            <dl className="flex gap-3 rounded-3xl bg-foreground/[0.04] px-4 py-3.5">
              {facts.map(([label, value]) => (
                <div key={label} className="min-w-0 flex-1">
                  <dt className="truncate text-xs text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 text-sm font-semibold whitespace-nowrap tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          )}

          {guided && printer && detail && !active && !sentOnce && (
            <PrintChecks
              printer={printer.name}
              printerReady={detail.printer.online && !busyNow}
              filament={filamentCheck}
              needed={formatGrams(used.reduce((sum, u) => sum + u.grams, 0))}
              byCamera={byCamera}
            />
          )}

          {!bambu && (
            <div className="flex items-center justify-between gap-2 pl-1 text-xs text-muted-foreground">
              <span className="min-w-0 truncate" title={who}>
                {who && t.printer.signedAs(who)}
              </span>
              <Button variant="ghost" size="xs" className="shrink-0" onClick={onSignOut}>
                {t.printer.signOut}
              </Button>
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
        {printer && !detail && !error && <Busy label={t.printer.loadingPrinters} />}

        {active && (
          <section className="flex flex-col gap-2 rounded-3xl bg-foreground/[0.04] p-4" aria-live="polite">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">{t.printer.jobTitle}</p>
              <span className="text-xs text-muted-foreground">
                {active.state === "preparing" && prep?.stage ? t.printer.prep.now[prep.stage] : t.printer.jobState[active.state]}
              </span>
            </div>
            <p className="truncate text-sm">{active.name}</p>
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={active.progress} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out" style={{ width: `${active.progress}%` }} />
            </div>
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="font-num">{active.progress}%</span>
              {!!active.remainingMinutes && <span>{t.printer.remaining(active.remainingMinutes)}</span>}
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

        {!active && <FloatingNotice slice={props.inAir} />}
        {detail && byHand && !active && hasAce && (
          <p role="status" className="rounded-xl bg-warning/10 px-3 py-2 text-sm">
            {t.manualSwap.aceAttached}
          </p>
        )}
        {detail && byHand && !active && !hasAce && (
          <section className="flex flex-col gap-2 rounded-3xl bg-foreground/[0.04] p-4">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Hand aria-hidden="true" className="size-4 text-muted-foreground" />
              {t.manualSwap.title(byHand.swaps)}
            </p>
            {load !== "none" && <p className={`text-sm ${load === "tooMany" ? "text-destructive" : "text-muted-foreground"}`}>{t.manualSwap.verdict[load]}</p>}
            <p className="text-sm">
              {t.manualSwap.startWith}{" "}
              <span className="font-medium">{t.manualSwap.slot(byHand.start, (props.plateMaterials[byHand.start - 1] ?? "").replace(/ @.*$/, ""))}</span>
            </p>
            {byHand.swaps > 0 && (
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="swap-stay" className="text-sm">
                  {t.manualSwap.confirm(byHand.swaps)}
                </label>
                <Switch id="swap-stay" checked={willStay} onCheckedChange={setWillStay} />
              </div>
            )}
          </section>
        )}

        {missing !== null && !active && !readOnly && (
          <p role="status" className="rounded-xl bg-warning/10 px-3 py-2 text-sm">
            {missing}
          </p>
        )}

        {detail && hasAce && !byHand && !active && !readOnly && (
          <FilamentPicker
            used={used}
            boxes={detail.ace}
            chosen={chosen}
            onChosen={(next) => printerId !== null && setPicked({ printerId, slots: next })}
            spools={spools}
            plateMaterials={plateMaterials}
            plateColors={plateColors}
            plateNozzles={props.plateNozzles}
            feeds={feeds}
            low={lowSlotWarnings}
            complete={mapping !== null || missing !== null}
            onRefresh={() => printerId !== null && void loadDetail(printerId)}
          />
        )}

        {/* Where only another app may start the print, it asks for these itself. */}
        {detail && !active && !readOnly && (
          <section className="flex flex-col gap-2 rounded-3xl bg-foreground/[0.04] p-4">
            <h3 className="text-sm font-semibold">{t.printer.options.title}</h3>
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 max-[520px]:grid-cols-1">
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
                      <label htmlFor={id} className={cn("block text-sm font-medium", !supported && "text-muted-foreground")}>
                        {label}
                      </label>
                      <p className="text-xs leading-snug text-pretty text-muted-foreground">{supported ? hint : t.printer.options.unsupported}</p>
                    </div>
                    <Switch id={id} checked={supported && options[key]} disabled={!supported} onCheckedChange={(checked) => toggleOption(key, checked)} />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {printer && wrongModel && (
          <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm">
            {t.printer.wrongModel(props.model ?? "", printer.model)}
          </p>
        )}
        {detail && !active && (
          <section className="flex items-center justify-between gap-4 rounded-3xl bg-foreground/[0.04] p-4">
            {cameraKnowsBed ? (
              <>
                <div className="min-w-0">
                  <label htmlFor="print-check-bed" className="block text-sm font-medium">
                    {t.printer.bed.send.label}
                  </label>
                  <p className="text-xs text-muted-foreground">{checkBed ? t.printer.bed.send.hint : t.printer.bed.send.unknown}</p>
                </div>
                <Switch
                  id="print-check-bed"
                  checked={checkBed}
                  onCheckedChange={(on) => setHelp("bed", on)}
                />
              </>
            ) : (
              <>
                <p className="text-sm">{t.printer.bed.send.unknown}</p>
                {canLearnBed && (
                  <Button variant="outline" size="sm" disabled={!detail.printer.online || busyNow} onClick={() => setBedDialog("learn")}>
                    {t.printer.bed.send.learn}
                  </Button>
                )}
              </>
            )}
          </section>
        )}

        {detail && busyNow && !sentOnce && (
          <p role="status" className="rounded-xl bg-warning/10 px-3 py-2 text-sm">
            {t.printer.busyBlock(detail.printer.name)}
          </p>
        )}
        {detail && !detail.printer.online && (
          <p role="status" className="rounded-xl bg-muted px-3 py-2 text-sm text-muted-foreground">
            {detail.local ? errorText({ code: detail.local.problem ?? "bambuOffline", detail: "" }) : t.printer.offlineBlock(detail.printer.name)}
          </p>
        )}
        {detail && detail.printer.online && readOnly && !active && (
          <div role="status" className="flex flex-col items-start gap-2.5 rounded-xl bg-warning/10 px-3 py-2.5 text-sm">
            <p className="text-pretty">{t.bambu.send.locked}</p>
            <ModeGuideButton />
          </div>
        )}
        {sending && share !== null && (
          <div className="flex flex-col gap-1.5">
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={t.printer.send} aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full origin-left rounded-full bg-primary transition-transform duration-300 ease-out" style={{ transform: `scaleX(${share})` }} />
            </div>
          </div>
        )}
        {props.stale && <p className="text-sm text-warning">{t.printer.stale}</p>}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        </div>
      </DialogBody>
      {active && props.onOpenWorkbench && (
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              props.onOpenChange(false);
              props.onOpenWorkbench?.();
            }}
          >
            {t.printer.openWorkbench}
          </Button>
        </DialogFooter>
      )}

      {!active && (
        <DialogFooter>
          {sentOnce && props.onOpenWorkbench && (
            <Button
              onClick={() => {
                props.onOpenChange(false);
                props.onOpenWorkbench?.();
              }}
            >
                {t.printer.openWorkbench}
            </Button>
          )}
          {readOnly && props.onBambuConnect && !sentOnce && (
            <Button disabled={props.stale} onClick={props.onBambuConnect}>
              {t.printer.bambuConnect}
            </Button>
          )}
          {/* Once per window: the printer takes a while to say that it is busy, and a second tap would print twice. */}
          {!sentOnce && !(readOnly && props.onBambuConnect) && (
            <Button disabled={!canSend} onClick={() => (byCamera ? setBedDialog("print") : void send("person"))}>
              {sending && <Loader2 className="animate-spin" />}
              {sending
                ? bambu
                  ? share !== null && share < 1
                    ? t.bambu.send.uploading(Math.round(share * 100))
                    : t.bambu.send.starting
                  : t.printer.sending
                : filamentCheck === "low"
                  ? t.printer.printAnyway
                  : byCamera
                    ? t.printer.bed.send.check
                    : guided
                      ? t.printer.guided.bedEmpty
                      : t.printer.sendNow}
            </Button>
          )}
        </DialogFooter>
      )}

      {detail && bedDialog && (
        <Suspense fallback={null}>
          <BedCheckDialog
            printer={detail}
            onApproved={bedDialog === "print" ? (by) => void send(by) : undefined}
            onClose={() => {
              setBedDialog(null);
              loadBed(detail.printer.id);
            }}
          />
        </Suspense>
      )}
    </>
  );
}

function StatusPill({ printer, className }: { printer: CloudPrinter; className?: string }) {
  const [label, tone] = !printer.online
    ? [t.printer.offline, "bg-muted text-muted-foreground"]
    : printer.busy
      ? [t.printer.busy, "bg-amber-500/15 text-amber-700 dark:text-amber-300"]
      : [t.printer.online, "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"];
  return <span className={cn("shrink-0 rounded-full px-2.5 py-1 text-xs font-medium", tone, className)}>{label}</span>;
}
