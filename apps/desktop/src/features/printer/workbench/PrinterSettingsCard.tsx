import { Cpu, Download, Lightbulb, RefreshCw, Repeat, ShieldAlert, SlidersHorizontal, Undo2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import {
  DEFAULT_PRINT_OPTIONS,
  PRINT_OPTIONS_KEY,
  type AiSettingsInput,
  type PrinterDetail,
  type PrintOptions,
} from "../cloudApi";
import { pillBtn, pillInput, pillSelectTrigger } from "./pillStyles";

export type LightChannelSelection = "auto" | 1 | 2 | 3;

interface PrinterSettingsCardProps {
  detail: PrinterDetail;
  online: boolean;
  lightOn: boolean;
  lightChannel: LightChannelSelection;
  lightBrightness: number;
  onSetLight: (on: boolean, channel: LightChannelSelection, brightness: number) => Promise<void>;
  onChangeLightChannel: (channel: LightChannelSelection) => void;
  onChangeLightBrightness: (brightness: number) => void;
  onSetAiSettings: (settings: AiSettingsInput) => Promise<void>;
  onSetAutoFeed: (boxId: number, enabled: boolean) => Promise<void>;
  onRefreshAce: () => Promise<void>;
  onRetractAce: (boxId: number) => Promise<void>;
  onRenamePrinter: (name: string) => Promise<void>;
  onUpdatePrinterFirmware: (currentVersion: string) => Promise<void>;
  onUpdateAceFirmware: (boxId: number, name: string) => Promise<void>;
}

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

function savePrintOptions(options: PrintOptions): void {
  try {
    localStorage.setItem(PRINT_OPTIONS_KEY, JSON.stringify(options));
  } catch {
    // Ignore storage errors.
  }
}

export function PrinterSettingsCard({
  detail,
  online,
  lightOn,
  lightChannel,
  lightBrightness,
  onSetLight,
  onChangeLightChannel,
  onChangeLightBrightness,
  onSetAiSettings,
  onSetAutoFeed,
  onRefreshAce,
  onRetractAce,
  onRenamePrinter,
  onUpdatePrinterFirmware,
  onUpdateAceFirmware,
}: PrinterSettingsCardProps) {
  const [aiEnabled, setAiEnabled] = useState(true);
  const [aiSensitivity, setAiSensitivity] = useState<0 | 1 | 2>(1);
  const [aiNotice, setAiNotice] = useState<0 | 1 | 2>(1);
  const [options, setOptions] = useState<PrintOptions>(loadPrintOptions);
  const [nameDraft, setNameDraft] = useState(detail.printer.name);
  const [nameSourceId, setNameSourceId] = useState(detail.printer.id);
  const [confirmFw, setConfirmFw] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  if (nameSourceId !== detail.printer.id) {
    setNameSourceId(detail.printer.id);
    setNameDraft(detail.printer.name);
  }

  const togglePrintDefault = (key: keyof PrintOptions, value: boolean) => {
    setOptions((prev) => {
      const next = { ...prev, [key]: value };
      savePrintOptions(next);
      return next;
    });
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const s = t.printer.workbench.settings;
  const lightPresets = [25, 50, 100];

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">{s.title}</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">{s.subtitle}</p>
      </div>

      {/* Lighting */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
        <GroupHeader icon={<Lightbulb className="size-4 text-primary" />} title={s.light.title} hint={s.light.hint} />
        <div className="divide-y divide-border">
          <SettingRow label={s.light.state}>
            <Switch
              checked={lightOn}
              disabled={!online || busyKey === "light"}
              aria-label={s.light.state}
              onCheckedChange={(checked) => void run("light", () => onSetLight(checked, lightChannel, lightBrightness))}
            />
          </SettingRow>
          <SettingRow label={s.light.channel}>
            <Select
              value={String(lightChannel)}
              disabled={!online}
              onValueChange={(v) => {
                const next: LightChannelSelection = v === "auto" ? "auto" : (Number(v) as 1 | 2 | 3);
                onChangeLightChannel(next);
              }}
            >
              <SelectTrigger size="sm" aria-label={s.light.channel} className={cn("w-56", pillSelectTrigger)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["auto", "1", "2", "3"] as const).map((k) => (
                  <SelectItem key={k} value={k}>
                    {s.light.channels[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label={`${s.light.brightness} (${lightBrightness}%)`}>
            <div className="flex w-72 max-w-full items-center gap-2.5">
              <Slider
                min={10}
                max={100}
                step={5}
                disabled={!online}
                value={[lightBrightness]}
                thumbLabel={s.light.brightness}
                onValueChange={([v]) => onChangeLightBrightness(v ?? 100)}
                onValueCommit={([v]) => {
                  const bri = v ?? 100;
                  if (lightOn) void run("light", () => onSetLight(true, lightChannel, bri));
                }}
                className="flex-1"
              />
              <div className="flex items-center gap-1">
                {lightPresets.map((pct) => (
                  <Button
                    key={pct}
                    size="xs"
                    variant="ghost"
                    disabled={!online}
                    className={cn("tabular-nums", pillBtn(lightBrightness === pct ? "active" : "default"))}
                    onClick={() => {
                      onChangeLightBrightness(pct);
                      if (lightOn) void run("light", () => onSetLight(true, lightChannel, pct));
                    }}
                  >
                    {pct}%
                  </Button>
                ))}
              </div>
            </div>
          </SettingRow>
        </div>
      </section>

      {/* AI detection */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
        <GroupHeader icon={<ShieldAlert className="size-4 text-primary" />} title={s.ai.title} hint={s.ai.hint} />
        <div className="divide-y divide-border">
          <SettingRow label={s.ai.enabled}>
            <Switch
              checked={aiEnabled}
              disabled={!online}
              aria-label={s.ai.enabled}
              onCheckedChange={setAiEnabled}
            />
          </SettingRow>
          <SettingRow label={s.ai.sensitivity}>
            <Select
              value={String(aiSensitivity)}
              disabled={!online || !aiEnabled}
              onValueChange={(v) => setAiSensitivity(Number(v) as 0 | 1 | 2)}
            >
              <SelectTrigger size="sm" aria-label={s.ai.sensitivity} className={cn("w-44", pillSelectTrigger)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["0", "1", "2"] as const).map((k) => (
                  <SelectItem key={k} value={k}>
                    {s.ai.sensitivities[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          <SettingRow label={s.ai.action}>
            <Select
              value={String(aiNotice)}
              disabled={!online || !aiEnabled}
              onValueChange={(v) => setAiNotice(Number(v) as 0 | 1 | 2)}
            >
              <SelectTrigger size="sm" aria-label={s.ai.action} className={cn("w-52", pillSelectTrigger)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["0", "1", "2"] as const).map((k) => (
                  <SelectItem key={k} value={k}>
                    {s.ai.actions[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
          <div className="flex justify-end px-4 py-2.5">
            <Button
              size="sm"
              variant="ghost"
              disabled={!online || busyKey === "ai"}
              className={pillBtn("active")}
              onClick={() =>
                void run("ai", () =>
                  onSetAiSettings({ enabled: aiEnabled, sensitivity: aiSensitivity, noticeMode: aiNotice }),
                )
              }
            >
              {s.ai.apply}
            </Button>
          </div>
        </div>
      </section>

      {/* ACE & feed controls */}
      {detail.ace.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
          <GroupHeader icon={<Repeat className="size-4 text-primary" />} title={s.ace.title} hint={s.ace.hint} />
          <div className="divide-y divide-border">
            {detail.ace.map((box, idx) => (
              <SettingRow
                key={box.id}
                label={box.name ?? t.printer.workbench.ace.unitLabel(idx + 1)}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!online || busyKey === `retract-${box.id}`}
                    className={pillBtn()}
                    onClick={() => void run(`retract-${box.id}`, () => onRetractAce(box.id))}
                  >
                    <Undo2 />
                    {t.printer.workbench.ace.retract}
                  </Button>
                  {box.autoFeed !== null && (
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{s.ace.autoFeed}</span>
                      <Switch
                        checked={box.autoFeed}
                        disabled={!online}
                        aria-label={`${s.ace.autoFeed} ${idx + 1}`}
                        onCheckedChange={(checked) => void onSetAutoFeed(box.id, checked)}
                      />
                    </label>
                  )}
                </div>
              </SettingRow>
            ))}
            <div className="flex justify-end px-4 py-2.5">
              <Button
                size="sm"
                variant="ghost"
                disabled={!online || busyKey === "refresh-ace"}
                className={pillBtn()}
                onClick={() => void run("refresh-ace", onRefreshAce)}
              >
                <RefreshCw />
                {t.printer.workbench.ace.refreshSensors}
              </Button>
            </div>
          </div>
        </section>
      )}

      {/* Default pre-print options (shared with SendToPrinterDialog) */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
        <GroupHeader
          icon={<SlidersHorizontal className="size-4 text-primary" />}
          title={s.printDefaults.title}
          hint={s.printDefaults.hint}
        />
        <div className="divide-y divide-border">
          {(
            [
              ["autoLeveling", t.printer.options.autoLeveling, t.printer.options.autoLevelingHint],
              ["timelapse", t.printer.options.timelapse, t.printer.options.timelapseHint],
              ["vibrationCompensation", t.printer.options.vibrationCompensation, t.printer.options.vibrationCompensationHint],
              ["flowCalibration", t.printer.options.flowCalibration, t.printer.options.flowCalibrationHint],
            ] as const
          ).map(([key, label, hint]) => {
            const supported = detail.features[key] !== false;
            return (
              <SettingRow key={key} label={label} hint={supported ? hint : t.printer.options.unsupported}>
                <Switch
                  checked={supported && options[key]}
                  disabled={!supported}
                  aria-label={label}
                  onCheckedChange={(checked) => togglePrintDefault(key, checked)}
                />
              </SettingRow>
            );
          })}
        </div>
      </section>

      {/* Printer name & firmware updates */}
      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
        <GroupHeader icon={<Cpu className="size-4 text-primary" />} title={s.identity.title} />
        <div className="divide-y divide-border">
          <SettingRow label={s.identity.nameLabel}>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!nameDraft.trim()) return;
                void run("rename", () => onRenamePrinter(nameDraft.trim()));
              }}
            >
              <Input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                aria-label={s.identity.nameLabel}
                className={cn("h-8 w-48 text-xs", pillInput)}
              />
              <Button
                type="submit"
                size="sm"
                variant="ghost"
                disabled={!nameDraft.trim() || nameDraft.trim() === detail.printer.name || busyKey === "rename"}
                className={pillBtn()}
              >
                {s.identity.rename}
              </Button>
            </form>
          </SettingRow>

          <SettingRow
            label={s.identity.printerFw}
            hint={detail.device.firmware ?? t.printer.workbench.device.none}
          >
            {detail.device.firmwareUpdateAvailable && detail.device.firmware ? (
              confirmFw === "printer" ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!online || busyKey === "fw-printer"}
                    className={pillBtn("active")}
                    onClick={() => {
                      setConfirmFw(null);
                      void run("fw-printer", () => onUpdatePrinterFirmware(detail.device.firmware!));
                    }}
                  >
                    {s.identity.confirmUpdate}
                  </Button>
                  <Button size="xs" variant="ghost" className={pillBtn()} onClick={() => setConfirmFw(null)}>
                    {t.printer.keep}
                  </Button>
                </div>
              ) : (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!online}
                  className={pillBtn("active")}
                  onClick={() => setConfirmFw("printer")}
                >
                  <Download />
                  {s.identity.updateNow}
                </Button>
              )
            ) : (
              <span className="rounded-full border border-border px-2.5 py-0.5 text-2xs text-muted-foreground">
                {s.identity.upToDate}
              </span>
            )}
          </SettingRow>

          {detail.device.aceFirmware.map((fw) => {
            const key = `ace-${fw.boxId}`;
            return (
              <SettingRow key={fw.boxId} label={fw.name} hint={fw.version || t.printer.workbench.device.none}>
                {fw.updateAvailable ? (
                  confirmFw === key ? (
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={!online || busyKey === key}
                        className={pillBtn("active")}
                        onClick={() => {
                          setConfirmFw(null);
                          void run(key, () => onUpdateAceFirmware(fw.boxId, fw.name));
                        }}
                      >
                        {s.identity.confirmUpdate}
                      </Button>
                      <Button size="xs" variant="ghost" className={pillBtn()} onClick={() => setConfirmFw(null)}>
                        {t.printer.keep}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!online}
                      className={pillBtn("active")}
                      onClick={() => setConfirmFw(key)}
                    >
                      <Download />
                      {s.identity.updateNow}
                    </Button>
                  )
                ) : (
                  <span className="rounded-full border border-border px-2.5 py-0.5 text-2xs text-muted-foreground">
                    {s.identity.upToDate}
                  </span>
                )}
              </SettingRow>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function GroupHeader({ icon, title, hint }: { icon: React.ReactNode; title: string; hint?: string }) {
  return (
    <div className="border-b border-border px-4 py-3">
      <div className="flex items-center gap-2">
        {icon}
        <h3 className="text-sm font-semibold">{title}</h3>
      </div>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SettingRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-2xs text-muted-foreground">{hint}</span>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}
