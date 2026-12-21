import {
  ChevronRight,
  Cpu,
  Disc3,
  Flame,
  LayoutGrid,
  Lightbulb,
  Move,
  RefreshCw,
  Repeat,
  ScanLine,
  Search,
  SlidersHorizontal,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { LayoutGroup, motion } from "motion/react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { BrixellLogoLoader } from "@/components/brand/BrixellLogoLoader";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n/pt-BR";
import { APPLE_SPRING, BRIXELL_EASE, tabPanelTransition } from "@/lib/motion";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useAccounts } from "../accounts/AccountsContext";
import { ProviderLogo } from "../accounts/ProviderLogo";
import { asAppError } from "../slicer/api";
import { useSlicer } from "../slicer/SlicerContext";
import { PrinterArt } from "../slicer/ui/PrinterArt";
import { printerPhoto } from "../slicer/ui/printerPhoto";
import { slotsFromAce } from "./aceSync";
import {
  cloudApi,
  pickPrinter,
  rememberPrinter,
  type AiSettingsInput,
  type CloudAceSlot,
  type CloudJob,
  type CloudPrinter,
  type CloudStatus,
  type FanChannel,
  type JobControl,
  type MoveAxis,
  type MoveDirection,
  type PrinterDetail,
} from "./cloudApi";
import { errorText } from "./SendToPrinterDialog";
import { AcePanel } from "./workbench/AcePanel";
import { AxisControlCard } from "./workbench/AxisControlCard";
import type { BedCheckResult } from "./workbench/bedCheck";
import type { BrixActionId } from "./workbench/brixAdvisor";
import { BrixCopilot } from "./workbench/BrixCopilot";
import { CameraPanel } from "./workbench/CameraPanel";
import { CurrentTaskCard } from "./workbench/CurrentTaskCard";
import { DeviceInfoCard } from "./workbench/DeviceInfoCard";
import { recommendDrying } from "./workbench/dryingAdvisor";
import { FilamentSpool } from "./workbench/FilamentSpool";
import {
  DEFAULT_CAPACITY_GRAMS,
  formatGrams,
  loadSpoolInventory,
  reconcileInventory,
  saveSpoolInventory,
  spoolFillLevel,
  updateSpoolWeight,
  type SpoolInventory,
} from "./workbench/filamentTracker";
import { pillBtn, pillSelectTrigger } from "./workbench/pillStyles";
import { PrinterSettingsCard, type LightChannelSelection } from "./workbench/PrinterSettingsCard";
import { ThermalFanCard } from "./workbench/ThermalFanCard";
import { matchTabSubFeatures, normalizeSearchText, type WorkbenchFeature } from "./workbench/workbenchFeatures";
import { useWorkbenchTab, type WorkbenchSideTab } from "./workbench/workbenchNav";

type Phase = { kind: "checking" } | { kind: "signedOut" } | { kind: "ready"; status: CloudStatus };
type SideTab = WorkbenchSideTab;

const POLL_ACTIVE_MS = 5_000;
const POLL_IDLE_MS = 10_000;

const NAV_GROUPS: { groupKey: keyof typeof t.printer.workbench.groups; items: { id: SideTab; Icon: typeof LayoutGrid }[] }[] = [
  {
    groupKey: "monitor",
    items: [
      { id: "overview", Icon: LayoutGrid },
      { id: "ace", Icon: Disc3 },
      { id: "brix", Icon: Sparkles },
    ],
  },
  {
    groupKey: "control",
    items: [
      { id: "thermal", Icon: Flame },
      { id: "axis", Icon: Move },
    ],
  },
  {
    groupKey: "printer",
    items: [
      { id: "settings", Icon: SlidersHorizontal },
      { id: "device", Icon: Cpu },
    ],
  },
];

export function PrinterWorkbench() {
  const desktop = inDesktopApp();
  const accounts = useAccounts();
  const { state, dispatch } = useSlicer();

  const [phase, setPhase] = useState<Phase>(desktop ? { kind: "checking" } : { kind: "signedOut" });
  const [printers, setPrinters] = useState<CloudPrinter[] | null>(null);
  const [printerId, setPrinterId] = useState<number | null>(null);
  const [detail, setDetail] = useState<PrinterDetail | null>(null);
  const [job, setJob] = useState<CloudJob | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [lightOn, setLightOn] = useState(false);
  const [lightChannel, setLightChannel] = useState<LightChannelSelection>("auto");
  const [lightBrightness, setLightBrightness] = useState(100);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useWorkbenchTab();
  const [navQuery, setNavQuery] = useState("");
  const [bedCheck, setBedCheck] = useState<BedCheckResult | null>(null);
  const [scanSignal, setScanSignal] = useState(0);
  const [openSignal, setOpenSignal] = useState(0);
  const [spoolsState, setSpoolsState] = useState<{ printerId: number | null; inventory: SpoolInventory }>({
    printerId: null,
    inventory: {},
  });

  const activeSpools: SpoolInventory =
    printerId === null ? {} : spoolsState.printerId === printerId ? spoolsState.inventory : loadSpoolInventory(printerId);

  const checkAuth = useCallback(() => {
    if (!desktop) return;
    void cloudApi.status().then(
      (status) => {
        setError(null);
        setPhase(status.signedIn ? { kind: "ready", status } : { kind: "signedOut" });
      },
      (e: unknown) => {
        setError(errorText(asAppError(e)));
        setPhase({ kind: "signedOut" });
      },
    );
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    checkAuth();
    let un: (() => void) | undefined;
    let alive = true;
    void cloudApi
      .onLogin((ok) => {
        if (ok) checkAuth();
      })
      .then((f) => {
        if (alive) un = f;
        else f();
      });
    return () => {
      alive = false;
      un?.();
    };
  }, [desktop, checkAuth]);

  const handleError = useCallback((e: unknown, silent = false) => {
    const err = asAppError(e);
    if (err.code === "cloudExpired" || err.code === "cloudNoToken") {
      setPhase({ kind: "signedOut" });
      setPrinters(null);
      setDetail(null);
      setJob(null);
      return;
    }
    const msg = errorText(err);
    if (!silent) toast.error(msg);
    setError(msg);
  }, []);

  useEffect(() => {
    if (phase.kind !== "ready") return;
    void cloudApi.printers().then(
      (list) => {
        setError(null);
        setPrinters(list);
        const pick = pickPrinter(list);
        setPrinterId((cur) => cur ?? pick?.id ?? null);
      },
      (e: unknown) => handleError(e, true),
    );
  }, [phase.kind, handleError]);

  const loadSnapshot = useCallback(
    (id: number, showErrors = false) =>
      Promise.all([cloudApi.printerDetail(id), cloudApi.job(id)]).then(
        ([d, j]) => {
          setError(null);
          setDetail(d);
          setJob(j);
          setUpdatedAt(new Date());
          const currentInv = loadSpoolInventory(id);
          const { inventory, changed } = reconcileInventory(currentInv, d, j, Date.now());
          if (changed) saveSpoolInventory(id, inventory);
          setSpoolsState({ printerId: id, inventory });
        },
        (e: unknown) => handleError(e, !showErrors),
      ),
    [handleError],
  );

  const manualRefresh = () => {
    if (printerId === null) return;
    setRefreshing(true);
    void loadSnapshot(printerId, true).finally(() => setRefreshing(false));
  };

  useEffect(() => {
    if (phase.kind !== "ready" || printerId === null) return;
    rememberPrinter(printerId);
    void loadSnapshot(printerId);
  }, [phase.kind, printerId, loadSnapshot]);

  const shownDetail = detail && detail.printer.id === printerId ? detail : null;
  const shownJob = job && job.printerId === printerId ? job : null;
  const activeJob =
    shownJob && (shownJob.state === "printing" || shownJob.state === "paused" || shownJob.state === "preparing")
      ? shownJob
      : null;
  const dryingActive = !!shownDetail?.ace.some((b) => b.drying?.active);
  const pollMs = activeJob || dryingActive ? POLL_ACTIVE_MS : POLL_IDLE_MS;

  useEffect(() => {
    if (phase.kind !== "ready" || printerId === null) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const startTimer = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => {
        if (document.visibilityState === "visible") {
          void loadSnapshot(printerId);
        }
      }, pollMs);
    };
    startTimer();
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void loadSnapshot(printerId);
        startTimer();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [phase.kind, printerId, pollMs, loadSnapshot]);

  const onUpdateSpoolWeight = useCallback(
    (slot: CloudAceSlot, remainingGrams: number, capacityGrams: number) => {
      if (printerId === null) return;
      const base = loadSpoolInventory(printerId);
      const next = updateSpoolWeight(base, slot, remainingGrams, capacityGrams, Date.now());
      saveSpoolInventory(printerId, next);
      setSpoolsState({ printerId, inventory: next });
    },
    [printerId],
  );

  const syncAce = () => {
    if (!shownDetail || !state.setup) return;
    const next = slotsFromAce(shownDetail, state.setup.filaments, state.slots, state.slots[0]?.filament ?? "");
    dispatch({ type: "syncSlots", slots: next });
    const allSlots = shownDetail.ace.flatMap((b) => b.slots);
    toast.success(t.printer.workbench.aceSynced(shownDetail.printer.name, allSlots.filter((s) => s.loaded).length, allSlots.length));
  };

  const resolveLightType = (channel: LightChannelSelection): number | null => {
    if (channel !== "auto") return channel;
    return null;
  };

  const sendLight = async (on: boolean, channel = lightChannel, brightness = lightBrightness) => {
    if (!shownDetail) return;
    try {
      await cloudApi.setLight(
        shownDetail.printer.id,
        activeJob?.projectId ?? null,
        on,
        resolveLightType(channel),
        brightness,
      );
      setLightOn(on);
      toast.success(t.printer.workbench.lightSent(on));
    } catch (e) {
      handleError(e);
    }
  };

  const toggleLight = async () => {
    await sendLight(!lightOn);
  };

  const onControl = async (control: JobControl) => {
    if (!shownJob || printerId === null) return;
    try {
      await cloudApi.control(printerId, shownJob.projectId, control);
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSpeedMode = async (mode: number) => {
    if (!shownJob || printerId === null) return;
    try {
      await cloudApi.setSpeedMode(printerId, shownJob.projectId, mode);
      const title = shownJob.speedModes.find((m) => m.mode === mode)?.title ?? String(mode);
      toast.success(t.printer.workbench.task.speedUpdated(title));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetTemperature = async (nozzle: number | null, bed: number | null) => {
    if (printerId === null) return;
    try {
      await cloudApi.setTemperature(printerId, nozzle, bed);
      if (nozzle === 0 && bed === 0) toast.success(t.printer.workbench.thermal.coolDownSent);
      else if (nozzle !== null && bed !== null) toast.success(t.printer.workbench.thermal.presetSent(`${nozzle}°/${bed}°`));
      else if (nozzle !== null) toast.success(t.printer.workbench.thermal.tempSent(t.printer.workbench.thermal.nozzle, nozzle));
      else if (bed !== null) toast.success(t.printer.workbench.thermal.tempSent(t.printer.workbench.thermal.bed, bed));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetFan = async (speedPct: number, channel: FanChannel) => {
    if (printerId === null) return;
    try {
      await cloudApi.setFan(printerId, speedPct, channel);
      toast.success(t.printer.workbench.thermal.fanSent(speedPct));
    } catch (e) {
      handleError(e);
    }
  };

  const onMove = async (axis: MoveAxis, direction: MoveDirection, distanceMm: number) => {
    if (printerId === null) return;
    try {
      await cloudApi.moveAxis(printerId, axis, direction, distanceMm);
      toast.success(t.printer.workbench.axis.moved);
    } catch (e) {
      handleError(e);
    }
  };

  const onHomeAll = async () => {
    if (printerId === null) return;
    try {
      await cloudApi.moveAxis(printerId, "xy", "home", 0);
      await cloudApi.moveAxis(printerId, "z", "home", 0);
      toast.success(t.printer.workbench.axis.homed);
    } catch (e) {
      handleError(e);
    }
  };

  const onDisengage = async () => {
    if (printerId === null) return;
    const choice = await confirm({
      tone: "warning",
      title: t.warnings.disengageTitle,
      description: t.warnings.disengageDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "confirm", label: t.warnings.disengageConfirm, variant: "destructive" },
      ],
    });
    if (choice !== "confirm") return;
    try {
      await cloudApi.disengageMotors(printerId);
      toast.success(t.printer.workbench.axis.disengaged);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetSlot = async (boxId: number, localIndex: number, material: string, color: [number, number, number]) => {
    if (printerId === null) return;
    try {
      await cloudApi.setAceSlot(printerId, boxId, localIndex, material, color);
      toast.success(t.printer.workbench.ace.slotSaved(localIndex + 1));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetAutoFeed = async (boxId: number, enabled: boolean) => {
    if (printerId === null) return;
    try {
      await cloudApi.setAceAutoFeed(printerId, boxId, enabled);
      toast.success(t.printer.workbench.ace.autoFeedSent(enabled));
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetDrying = async (boxId: number, active: boolean, targetTemp: number, durationMinutes: number) => {
    if (printerId === null) return;
    try {
      await cloudApi.setDrying(printerId, boxId, active, targetTemp, durationMinutes);
      toast.success(
        active
          ? t.printer.workbench.ace.drying.started(targetTemp, Math.round(durationMinutes / 60))
          : t.printer.workbench.ace.drying.stopped,
      );
      await loadSnapshot(printerId);
    } catch (e) {
      handleError(e);
    }
  };

  const onRefreshAce = async () => {
    if (printerId === null) return;
    try {
      await cloudApi.refreshAce(printerId);
      toast.success(t.printer.workbench.ace.sensorsRefreshed);
    } catch (e) {
      handleError(e);
    }
  };

  const onFeedSlot = async (boxId: number, localIndex: number) => {
    if (printerId === null) return;
    try {
      await cloudApi.aceFeedFilament(printerId, boxId, localIndex, "feed");
      toast.success(t.printer.workbench.ace.feedSent(localIndex + 1));
    } catch (e) {
      handleError(e);
    }
  };

  const onRetractAce = async (boxId: number) => {
    if (printerId === null) return;
    try {
      await cloudApi.aceFeedFilament(printerId, boxId, -1, "retract");
      toast.success(t.printer.workbench.ace.retractSent);
    } catch (e) {
      handleError(e);
    }
  };

  const onSetAiSettings = async (settings: AiSettingsInput) => {
    if (printerId === null) return;
    try {
      await cloudApi.setAiSettings(printerId, settings);
      toast.success(t.printer.workbench.settings.ai.saved);
    } catch (e) {
      handleError(e);
    }
  };

  const onRenamePrinter = async (name: string) => {
    if (printerId === null) return;
    try {
      const updatedName = await cloudApi.renamePrinter(printerId, name);
      setPrinters((prev) => prev?.map((p) => (p.id === printerId ? { ...p, name: updatedName } : p)) ?? null);
      setDetail((prev) => (prev && prev.printer.id === printerId ? { ...prev, printer: { ...prev.printer, name: updatedName } } : prev));
      toast.success(t.printer.workbench.settings.identity.renamed(updatedName));
    } catch (e) {
      handleError(e);
    }
  };

  const onUpdatePrinterFirmware = async (currentVersion: string) => {
    if (printerId === null) return;
    const targetName = shownDetail?.printer.name ?? "Impressora";
    const choice = await confirm({
      tone: "warning",
      title: t.warnings.firmwareTitle(targetName),
      description: t.warnings.firmwareDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "update", label: t.warnings.firmwareConfirm, variant: "default" },
      ],
    });
    if (choice !== "update") return;
    try {
      await cloudApi.updatePrinterFirmware(printerId, currentVersion);
      toast.success(t.printer.workbench.settings.identity.updatingPrinter);
    } catch (e) {
      handleError(e);
    }
  };

  const onUpdateAceFirmware = async (boxId: number, name: string) => {
    if (printerId === null) return;
    const choice = await confirm({
      tone: "warning",
      title: t.warnings.firmwareTitle(name),
      description: t.warnings.firmwareDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "update", label: t.warnings.firmwareConfirm, variant: "default" },
      ],
    });
    if (choice !== "update") return;
    try {
      await cloudApi.updateAceFirmware(printerId, boxId);
      toast.success(t.printer.workbench.settings.identity.updatingAce(name));
    } catch (e) {
      handleError(e);
    }
  };

  const handleBrixAction = async (action: BrixActionId) => {
    switch (action) {
      case "checkBed":
        setActiveTab("overview");
        setScanSignal((n) => n + 1);
        return;
      case "openCamera":
        setActiveTab("overview");
        setOpenSignal((n) => n + 1);
        return;
      case "startRecommendedDry": {
        if (!shownDetail?.ace[0]) return;
        const box = shownDetail.ace[0];
        const rec = recommendDrying(box.slots);
        setActiveTab("ace");
        await onSetDrying(box.id, true, rec.temp, rec.hours * 60);
        return;
      }
      case "preheatPla":
        setActiveTab("thermal");
        await onSetTemperature(210, 60);
        return;
      case "preheatPetg":
        setActiveTab("thermal");
        await onSetTemperature(240, 75);
        return;
      case "coolDown":
        setActiveTab("thermal");
        await onSetTemperature(0, 0);
        return;
      case "toggleLight":
        await toggleLight();
        return;
      case "silentMode": {
        const silent = shownJob?.speedModes.find((m) => m.title.toLowerCase().includes("silen") || m.mode === 1);
        if (silent) await onSpeedMode(silent.mode);
        return;
      }
      case "homeAll":
        setActiveTab("axis");
        await onHomeAll();
        return;
      case "syncAce":
        syncAce();
        return;
    }
  };

  // Signed-out / desktop-only view
  if (!desktop || phase.kind === "signedOut") {
    const photo = printerPhoto(state.setup?.machine.model);
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-border bg-card p-8 text-center shadow-card">
          <div className="w-40 rounded-2xl bg-muted/60 p-4">
            {photo ? (
              <img src={photo.src} alt={photo.alt} draggable={false} className="mx-auto aspect-square w-full object-contain drop-shadow-md" />
            ) : (
              <PrinterArt className="mx-auto w-full" slots={state.slots.map((s) => s.color)} />
            )}
          </div>
          <div>
            <h1 className="text-lg font-semibold">{t.printer.workbench.signedOutTitle}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {desktop ? t.printer.workbench.signedOutBody : t.printer.workbench.desktopOnly}
            </p>
          </div>
          {error && (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
          {desktop && (
            <Button variant="ghost" className={pillBtn("active")} onClick={() => accounts.setOpen(true)}>
              <UserRound />
              {t.printer.workbench.openAccounts}
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (phase.kind === "checking" || (printers === null && !error)) {
    return (
      <motion.div {...tabPanelTransition} className="flex h-full items-center justify-center p-8">
        <BrixellLogoLoader size={64} label={t.printer.loadingPrinters} />
      </motion.div>
    );
  }

  if (printers && printers.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="flex max-w-sm flex-col items-center gap-3 rounded-2xl border border-border bg-card p-6 text-center shadow-card">
          <p className="text-sm text-muted-foreground">{t.printer.noPrinters}</p>
          <Button variant="ghost" size="sm" className={pillBtn()} onClick={checkAuth}>
            <RefreshCw />
            {t.printer.refresh}
          </Button>
        </div>
      </div>
    );
  }

  const online = shownDetail?.printer.online ?? false;
  const busy = !!shownDetail && (shownDetail.printer.busy || !!activeJob);
  const timeText = updatedAt?.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const jobBadge =
    activeJob && activeJob.currentLayer !== null && activeJob.totalLayers !== null
      ? `${activeJob.progress}% · ${activeJob.currentLayer}/${activeJob.totalLayers}`
      : activeJob
        ? `${activeJob.progress}%`
        : undefined;

  const allSlots = shownDetail?.ace.flatMap((b) => b.slots) ?? [];
  const lowSpoolCount = allSlots.filter((s) => {
    if (!s.loaded) return false;
    const entry = activeSpools[String(s.index)];
    if (!entry) return false;
    return spoolFillLevel(entry.remainingGrams, entry.capacityGrams).status !== "ok";
  }).length;

  const normalizedQuery = normalizeSearchText(navQuery.trim());
  const visibleGroups = normalizedQuery
    ? NAV_GROUPS.map((group) => {
        const groupMatch = normalizeSearchText(t.printer.workbench.groups[group.groupKey]).includes(normalizedQuery);
        return {
          ...group,
          items: group.items
            .map((item) => {
              const tabMatch = groupMatch || normalizeSearchText(t.printer.workbench.tabs[item.id]).includes(normalizedQuery);
              const subMatches = matchTabSubFeatures(item.id, navQuery);
              if (!tabMatch && subMatches.length === 0) return null;
              return { ...item, subMatches };
            })
            .filter((x): x is { id: SideTab; Icon: typeof LayoutGrid; subMatches: WorkbenchFeature[] } => x !== null),
        };
      }).filter((g) => g.items.length > 0)
    : NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.map((item) => ({ ...item, subMatches: [] as WorkbenchFeature[] })),
      }));

  const firstMatchedTab = visibleGroups[0]?.items[0]?.id ?? null;
  const activePrinter = shownDetail?.printer ?? printers?.find((p) => p.id === printerId) ?? printers?.[0] ?? null;
  const printerName = activePrinter?.name ?? t.printer.workbench.title;
  const activeModel = activePrinter?.model ?? state.setup?.machine.model;
  const activePhoto = printerPhoto(activeModel);
  const slotColors = allSlots.slice(0, 4).map((s) => `rgb(${s.color[0]}, ${s.color[1]}, ${s.color[2]})`);

  const handleSelectSubFeature = (feat: WorkbenchFeature) => {
    setActiveTab(feat.tab);
    if (feat.id === "bedCheck" && online) {
      setScanSignal((n) => n + 1);
    } else if (feat.id === "camera" && online) {
      setOpenSignal((n) => n + 1);
    }
  };

  return (
    <TabsPrimitive.Root
      orientation="vertical"
      value={activeTab}
      onValueChange={(v) => setActiveTab(v as SideTab)}
      className="grid h-full min-h-0 grid-cols-[252px_minmax(0,1fr)] max-[860px]:grid-cols-1"
    >
      {/* Left vertical side tabs rail (OpenBot settings sidebar style) */}
      <nav
        aria-label={t.printer.workbench.title}
        className="flex min-h-0 flex-col gap-3 border-r border-border bg-sidebar/75 p-3 max-[860px]:border-r-0 max-[860px]:border-b"
      >
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2.5 px-1">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
              <ProviderLogo id="anycubic" className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              {printers && printers.length > 1 ? (
                <Select value={printerId === null ? undefined : String(printerId)} onValueChange={(v) => setPrinterId(Number(v))}>
                  <SelectTrigger size="sm" aria-label={t.printer.workbench.title} className={cn("h-7 w-full font-semibold", pillSelectTrigger)}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {printers.map((p) => (
                      <SelectItem key={p.id} value={String(p.id)}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <>
                  <h1 className="truncate text-sm leading-tight font-semibold tracking-tight">{printerName}</h1>
                  <span className="block truncate text-2xs leading-tight text-muted-foreground">{t.printer.workbench.brandLabel}</span>
                </>
              )}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && firstMatchedTab) {
                  e.preventDefault();
                  setActiveTab(firstMatchedTab);
                }
              }}
              placeholder={t.printer.workbench.searchPlaceholder}
              aria-label={t.printer.workbench.searchPlaceholder}
              className="h-8.5 w-full rounded-full border border-border bg-muted/45 pr-8 pl-8 text-xs text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-border-strong focus:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-search-cancel-button]:hidden"
            />
            {navQuery.trim().length > 0 && (
              <button
                type="button"
                aria-label={t.printer.workbench.clearSearch}
                onClick={() => setNavQuery("")}
                className="absolute top-1/2 right-2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            )}
          </div>
        </div>

        <LayoutGroup id="printer-workbench-nav">
          <TabsPrimitive.List className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto max-[860px]:flex-row max-[860px]:overflow-x-auto">
            {visibleGroups.map(({ groupKey, items }, groupIndex) => (
              <div key={groupKey} className="flex flex-col gap-0.5 max-[860px]:flex-row">
                {groupIndex > 0 && (
                  <span className="px-2.5 pt-2.5 pb-1 text-xs font-medium text-muted-foreground max-[860px]:hidden">
                    {t.printer.workbench.groups[groupKey]}
                  </span>
                )}
                {items.map(({ id, Icon, subMatches }) => (
                  <div key={id} className="flex flex-col gap-0.5">
                    <TabsPrimitive.Trigger
                      value={id}
                      className="relative flex h-9 w-full items-center justify-between gap-2.5 rounded-lg px-2.5 text-sm text-muted-foreground transition-colors outline-none hover:bg-accent/55 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=active]:font-medium data-[state=active]:text-foreground max-[860px]:w-auto max-[860px]:shrink-0"
                    >
                      {activeTab === id && (
                        <motion.span
                          layoutId="printer-workbench-pill"
                          aria-hidden="true"
                          transition={APPLE_SPRING}
                          style={{ willChange: "transform" }}
                          className="pointer-events-none absolute inset-0 rounded-lg border border-foreground/10 bg-accent dark:border-white/[0.1] dark:bg-white/[0.08]"
                        />
                      )}
                      <span className="relative z-10 flex items-center gap-2.5 truncate">
                        <Icon className="size-4 shrink-0" />
                        <span className="truncate">{t.printer.workbench.tabs[id]}</span>
                      </span>
                      {id === "ace" && lowSpoolCount > 0 && (
                        <span className="relative z-10 size-2 shrink-0 rounded-full bg-amber-500" aria-label={`${lowSpoolCount}`} />
                      )}
                      {id === "device" && shownDetail?.device.firmwareUpdateAvailable && (
                        <span className="relative z-10 size-2 shrink-0 rounded-full bg-primary" />
                      )}
                    </TabsPrimitive.Trigger>

                    {normalizedQuery && subMatches.length > 0 && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18, ease: BRIXELL_EASE }}
                        className="ml-4 flex flex-col gap-0.5 border-l border-border/80 py-0.5 pl-2.5 max-[860px]:hidden"
                      >
                        {subMatches.map((feat) => (
                          <button
                            key={feat.id}
                            type="button"
                            onClick={() => handleSelectSubFeature(feat)}
                            className="flex h-7 w-full items-center rounded-lg px-2 text-left text-xs text-muted-foreground transition-colors outline-none hover:bg-accent/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <span className="truncate">{t.printer.workbench.subFeatures[feat.id]}</span>
                          </button>
                        ))}
                      </motion.div>
                    )}
                  </div>
                ))}
              </div>
            ))}
            {visibleGroups.length === 0 && (
              <p className="px-2.5 py-2 text-xs text-muted-foreground">{t.launcher.empty}</p>
            )}
          </TabsPrimitive.List>
        </LayoutGroup>

        <div className="mt-auto pt-2 max-[860px]:hidden">
          <button
            type="button"
            onClick={() => setActiveTab("device")}
            className="group flex w-full flex-col gap-2 rounded-2xl border border-border bg-card/70 p-2.5 text-left shadow-card transition-colors outline-none hover:border-border-strong hover:bg-card focus-visible:outline-2 focus-visible:outline-ring"
          >
            <div className="relative flex h-24 w-full items-center justify-center overflow-hidden rounded-xl bg-gradient-to-b from-muted/55 to-muted/95 p-2">
              <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-2xs font-medium text-foreground backdrop-blur-sm">
                <ProviderLogo id="anycubic" className="size-3 text-primary" />
                {t.printer.workbench.brandLabel}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "absolute top-2.5 right-2.5 size-2 rounded-full ring-2 ring-background/80",
                  !online ? "bg-muted-foreground/45" : busy ? "bg-amber-500" : "bg-emerald-500",
                )}
              />
              {activePhoto ? (
                <img
                  src={activePhoto.src}
                  alt={activePhoto.alt}
                  draggable={false}
                  style={{ transitionTimingFunction: `cubic-bezier(${BRIXELL_EASE.join(",")})` }}
                  className="max-h-20 w-auto object-contain transition-transform duration-300 group-hover:scale-105"
                />
              ) : (
                <PrinterArt
                  slots={slotColors.length > 0 ? slotColors : undefined}
                  className="h-20 w-auto transition-transform duration-300 group-hover:scale-105"
                />
              )}
            </div>

            <div className="flex items-center gap-2 px-0.5">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-foreground">{printerName}</span>
                <span className="block truncate text-2xs text-muted-foreground">
                  {shownDetail ? (
                    <>
                      {!online ? t.printer.offline : busy ? t.printer.busy : t.printer.online}
                      {" · "}
                      <span className="font-num">
                        {shownDetail.temperatures.nozzle ?? "—"}° / {shownDetail.temperatures.bed ?? "—"}°
                      </span>
                    </>
                  ) : (
                    t.printer.workbench.tabs.device
                  )}
                </span>
              </span>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5" />
            </div>
          </button>
        </div>
      </nav>

      {/* Main right stage */}
      <div className="flex min-h-0 flex-col">
        {/* Clean minimal action bar with unfilled rounded-full pill buttons */}
        <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border px-5 py-2.5">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-semibold">{t.printer.workbench.tabs[activeTab]}</h2>
            {timeText && <span className="text-2xs text-muted-foreground tabular-nums">{t.printer.workbench.updatedAt(timeText)}</span>}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {shownDetail && shownDetail.features.camera !== false && (
              <Button
                size="sm"
                variant="ghost"
                disabled={!online}
                className={pillBtn()}
                onClick={() => {
                  setActiveTab("overview");
                  setScanSignal((n) => n + 1);
                }}
              >
                <ScanLine />
                {t.printer.workbench.camera.checkBed}
              </Button>
            )}
            {shownDetail && shownDetail.ace.length > 0 && state.setup && (
              <Button size="sm" variant="ghost" className={pillBtn()} onClick={syncAce}>
                <Repeat />
                {t.printer.workbench.syncAce}
              </Button>
            )}
            {shownDetail && shownDetail.features.light !== false && (
              <Hint label={lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={!online}
                  className={pillBtn(lightOn ? "active" : "default")}
                  aria-label={lightOn ? t.printer.workbench.lightOff : t.printer.workbench.lightOn}
                  onClick={() => void toggleLight()}
                >
                  <Lightbulb />
                </Button>
              </Hint>
            )}
            <Hint label={t.printer.refresh}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={pillBtn()}
                aria-label={t.printer.refresh}
                disabled={printerId === null || refreshing}
                onClick={manualRefresh}
              >
                <RefreshCw className={refreshing ? "animate-spin" : ""} />
              </Button>
            </Hint>
          </div>
        </header>

        <ScrollArea className="min-h-0 flex-1">
          <div className={cn("mx-auto flex flex-col gap-4 p-5", activeTab === "overview" ? "max-w-6xl" : "max-w-4xl")}>
            {error && (
              <p role="alert" className="rounded-xl border border-destructive/40 px-3.5 py-2 text-sm text-destructive">
                {error}
              </p>
            )}

            {!shownDetail && !error && (
              <div className="flex min-h-[45dvh] items-center justify-center">
                <BrixellLogoLoader size={56} label={t.printer.loadingPrinters} />
              </div>
            )}

            {shownDetail && !online && (
              <p role="status" className="rounded-xl border border-border px-3.5 py-2.5 text-sm text-muted-foreground">
                {t.printer.offlineBlock(shownDetail.printer.name)}
              </p>
            )}

            {shownDetail && (
              <>
                <TabsPrimitive.Content value="overview" className="outline-none">
                  <motion.div
                    {...tabPanelTransition}
                    className="grid grid-cols-[minmax(0,1.45fr)_minmax(310px,0.85fr)] items-start gap-4 max-[1040px]:grid-cols-1"
                  >
                    <div className="flex min-w-0 flex-col gap-4">
                      <CameraPanel
                        printerId={shownDetail.printer.id}
                        online={online}
                        busy={busy}
                        supported={shownDetail.features.camera}
                        axisMoveSupported={shownDetail.features.axisMove}
                        lightSupported={shownDetail.features.light}
                        bedDepthMm={shownDetail.device.buildVolume?.[1] ?? null}
                        lightOn={lightOn}
                        onToggleLight={toggleLight}
                        onMoveAxis={(axis, dir, dist) => cloudApi.moveAxis(shownDetail.printer.id, axis, dir, dist)}
                        scanSignal={scanSignal}
                        openSignal={openSignal}
                        onBedCheckResult={setBedCheck}
                        jobBadge={jobBadge}
                      />

                      {allSlots.length > 0 && (
                        <section className="flex flex-col gap-3 rounded-2xl border border-border bg-card/90 p-4 shadow-card">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <h3 className="text-sm font-semibold">{t.printer.workbench.ace.title}</h3>
                              {(shownDetail.ace[0]?.temp !== null && shownDetail.ace[0]?.temp !== undefined) ||
                              (shownDetail.ace[0]?.humidity !== null && shownDetail.ace[0]?.humidity !== undefined) ? (
                                <span className="rounded-full border border-border bg-muted/45 px-2 py-0.5 font-num text-2xs text-muted-foreground">
                                  {shownDetail.ace[0]?.temp !== null && shownDetail.ace[0]?.temp !== undefined ? `${shownDetail.ace[0].temp}°C` : "—"}
                                  {" · "}
                                  {shownDetail.ace[0]?.humidity !== null && shownDetail.ace[0]?.humidity !== undefined ? `${shownDetail.ace[0].humidity}%` : "—"}
                                </span>
                              ) : null}
                            </div>
                            <Button size="xs" variant="ghost" className={pillBtn()} onClick={() => setActiveTab("ace")}>
                              {t.printer.workbench.tabs.ace}
                              <ChevronRight />
                            </Button>
                          </div>
                          <div className="grid grid-cols-4 gap-2.5 max-[680px]:grid-cols-2">
                            {allSlots.slice(0, 8).map((slot) => {
                              const tracked = activeSpools[String(slot.index)];
                              const cap = tracked?.capacityGrams ?? DEFAULT_CAPACITY_GRAMS;
                              const rem = tracked?.remainingGrams ?? cap;
                              const lv = spoolFillLevel(rem, cap);
                              return (
                                <button
                                  key={slot.index}
                                  type="button"
                                  onClick={() => setActiveTab("ace")}
                                  className="group flex flex-col items-center gap-1 rounded-2xl border border-border bg-transparent px-2 py-2.5 text-center transition-colors hover:border-border-strong hover:bg-muted/40"
                                >
                                  <FilamentSpool
                                    color={slot.color}
                                    material={slot.material}
                                    loaded={slot.loaded}
                                    remainingGrams={rem}
                                    capacityGrams={cap}
                                    size={60}
                                  />
                                  <span className="text-2xs font-semibold">
                                    {slot.loaded ? slot.material || "PLA" : t.printer.workbench.ace.empty}
                                  </span>
                                  {slot.loaded && (
                                    <span
                                      className={cn(
                                        "font-num text-2xs",
                                        lv.status === "critical" || lv.status === "empty"
                                          ? "text-destructive"
                                          : lv.status === "low"
                                            ? "text-amber-700 dark:text-amber-300"
                                            : "text-muted-foreground",
                                      )}
                                    >
                                      {formatGrams(rem)}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </section>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-col gap-4">
                      <CurrentTaskCard
                        job={shownJob}
                        online={online}
                        busy={busy}
                        onControl={onControl}
                        onSpeedMode={onSpeedMode}
                        onGoPrepare={() => dispatch({ type: "setView", view: "prepare" })}
                      />

                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => setActiveTab("thermal")}
                          className="group flex flex-col gap-1.5 rounded-2xl border border-border bg-card/90 p-4 text-left shadow-card transition-colors hover:border-border-strong hover:bg-card focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>{t.printer.workbench.thermal.nozzle}</span>
                            <Flame className="size-3.5 text-amber-500" />
                          </span>
                          <span className="font-num text-xl leading-none">
                            {shownDetail.temperatures.nozzle ?? "—"}°
                          </span>
                          <span className="font-num text-2xs text-muted-foreground">
                            / {shownJob?.targetNozzleTemp ?? shownDetail.temperatures.targetNozzle ?? 0}°C
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setActiveTab("thermal")}
                          className="group flex flex-col gap-1.5 rounded-2xl border border-border bg-card/90 p-4 text-left shadow-card transition-colors hover:border-border-strong hover:bg-card focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>{t.printer.workbench.thermal.bed}</span>
                            <Flame className="size-3.5 text-primary" />
                          </span>
                          <span className="font-num text-xl leading-none">
                            {shownDetail.temperatures.bed ?? "—"}°
                          </span>
                          <span className="font-num text-2xs text-muted-foreground">
                            / {shownJob?.targetBedTemp ?? shownDetail.temperatures.targetBed ?? 0}°C
                          </span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveTab("brix")}
                        className="group flex items-center gap-3 rounded-2xl border border-border bg-card/90 p-4 text-left shadow-card transition-colors hover:border-primary/35 hover:bg-card focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-primary/25 bg-primary/12 text-primary">
                          <Sparkles className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{t.printer.workbench.tabs.brix}</span>
                          <span className="block truncate text-2xs text-muted-foreground">
                            {bedCheck?.status === "occupied"
                              ? t.printer.workbench.camera.bedOccupied(bedCheck.regionLabel ?? "na mesa", bedCheck.confidence)
                              : bedCheck?.status === "misaligned"
                                ? t.printer.workbench.camera.bedMisaligned
                                : bedCheck?.status === "clear"
                                  ? t.printer.workbench.camera.bedClear(
                                      bedCheck.confidence,
                                      bedCheck.mode === "calibrated"
                                        ? t.printer.workbench.camera.modeCalibrated
                                        : t.printer.workbench.camera.modeHeuristic,
                                    )
                                  : t.printer.workbench.camera.idleHint}
                          </span>
                        </span>
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:translate-x-0.5" />
                      </button>
                    </div>
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="ace" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <AcePanel
                      boxes={shownDetail.ace}
                      spools={activeSpools}
                      online={online}
                      printing={shownJob?.state === "printing"}
                      onUpdateSpoolWeight={onUpdateSpoolWeight}
                      onSetSlot={onSetSlot}
                      onSetAutoFeed={onSetAutoFeed}
                      onSetDrying={onSetDrying}
                      onRefreshAce={onRefreshAce}
                      onFeedSlot={onFeedSlot}
                      onRetract={onRetractAce}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="brix" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <BrixCopilot
                      context={{ detail: shownDetail, job: shownJob, bedCheck, lightOn, spools: activeSpools }}
                      busy={busy}
                      onAction={handleBrixAction}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="thermal" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <ThermalFanCard
                      temperatures={shownDetail.temperatures}
                      jobTargetNozzle={shownJob?.targetNozzleTemp ?? null}
                      jobTargetBed={shownJob?.targetBedTemp ?? null}
                      jobFanSpeed={shownJob?.fanSpeed ?? null}
                      online={online}
                      onSetTemperature={onSetTemperature}
                      onSetFan={onSetFan}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="axis" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <AxisControlCard
                      online={online}
                      busy={busy}
                      onMove={onMove}
                      onHomeAll={onHomeAll}
                      onDisengage={onDisengage}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="settings" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <PrinterSettingsCard
                      detail={shownDetail}
                      online={online}
                      lightOn={lightOn}
                      lightChannel={lightChannel}
                      lightBrightness={lightBrightness}
                      onSetLight={sendLight}
                      onChangeLightChannel={setLightChannel}
                      onChangeLightBrightness={setLightBrightness}
                      onSetAiSettings={onSetAiSettings}
                      onSetAutoFeed={onSetAutoFeed}
                      onRefreshAce={onRefreshAce}
                      onRetractAce={onRetractAce}
                      onRenamePrinter={onRenamePrinter}
                      onUpdatePrinterFirmware={onUpdatePrinterFirmware}
                      onUpdateAceFirmware={onUpdateAceFirmware}
                    />
                  </motion.div>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="device" className="outline-none">
                  <motion.div {...tabPanelTransition}>
                    <DeviceInfoCard printer={shownDetail.printer} device={shownDetail.device} />
                  </motion.div>
                </TabsPrimitive.Content>
              </>
            )}
          </div>
        </ScrollArea>
      </div>
    </TabsPrimitive.Root>
  );
}
