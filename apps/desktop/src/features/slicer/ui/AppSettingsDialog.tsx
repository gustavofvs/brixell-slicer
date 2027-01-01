import { useEffects, type EffectsPreference } from "@/lib/effects";
import { LayoutGroup, motion } from "motion/react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { RadioCard, RadioGroup } from "@/components/ui/radio-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ActivePill } from "@/components/ui/tabs";
import { t } from "@/i18n";
import { useLocale } from "@/i18n/language";
import { CURRENCIES, currencySymbol, useCurrency, type Currency } from "@/lib/currency";
import { LOCALES, type LocaleId } from "@/lib/locale";
import { useCelebrationPrefs } from "@/lib/celebrationPrefs";
import { forgetSites, trustedSites } from "@/lib/linkSites";
import { setPlateSetupOffered, usePlateSetupOffered } from "@/lib/plateSetupPrefs";
import { HELPS, setHelp, useHelpSwitches } from "@/lib/helpPrefs";
import { tabPanelTransition } from "@/lib/motion";
import { useSpoolStyle, type SpoolStyle } from "@/lib/spoolStyle";
import { formatList, formatNumber } from "@/lib/format";
import { inDesktopApp } from "@/lib/tauri";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { AboutCard } from "../../about/AboutCard";
import { BrixellCard } from "../../accounts/BrixellCard";
import { CountingSwitch } from "../../community/CountingSwitch";
import { AccountsList } from "../../accounts/AccountsList";
import { ErpSettings } from "../../erp/ErpSettings";
import { hubApi } from "../../hub/api";
import { useHub } from "../../hub/HubContext";
import type { CacheStats } from "../../hub/types";
import { LearnedSection } from "../../learn/LearnedSection";
import { FilamentSpool } from "../../printer/workbench/FilamentSpool";
import { UpdatesCard } from "../../updates/UpdatesCard";
import { startLesson } from "../../welcome/lesson";
import { api, asAppError } from "../api";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import { ACE_SLOTS, isStartingCost, startingCost } from "../state";
import type { CostInputs } from "../types";
import { NumberField } from "./NumberField";
import type { SettingsSection } from "./ShellContext";

const NAV: { group: "groupApp" | "groupWorkshop"; items: { id: SettingsSection }[] }[] = [
  { group: "groupApp", items: [{ id: "appearance" }, { id: "help" }, { id: "accounts" }, { id: "about" }] },
  { group: "groupWorkshop", items: [{ id: "costs" }, { id: "hub" }, { id: "erp" }] },
];

/** Settings window: left navigation, grouped rows on the right (OpenWork / OpenBot layout). */
export function AppSettingsDialog({ section, onSectionChange }: { section: SettingsSection | null; onSectionChange: (s: SettingsSection | null) => void }) {
  return (
    <Dialog open={section !== null} onOpenChange={(o) => !o && onSectionChange(null)}>
      <DialogContent closeLabel={t.appSettings.close} className="h-[min(660px,calc(100dvh-3rem))] max-w-4xl" aria-describedby={undefined}>
        <TabsPrimitive.Root
          orientation="vertical"
          value={section ?? "appearance"}
          onValueChange={(v) => onSectionChange(v as SettingsSection)}
          className="grid h-full min-h-0 grid-cols-[224px_minmax(0,1fr)]"
        >
          <nav className="flex flex-col gap-4 m-2 mr-0 rounded-[22px] bg-foreground/[0.045] p-3 pt-4">
            <DialogTitle className="px-2 text-xl">{t.appSettings.title}</DialogTitle>
            <LayoutGroup id="settings-nav">
              <TabsPrimitive.List aria-label={t.appSettings.title} className="flex flex-col gap-4">
                {NAV.map(({ group, items }) => (
                  <div key={group} className="flex flex-col gap-0.5">
                    <span className="px-2 pb-1 text-xs text-muted-foreground">{t.appSettings[group]}</span>
                    {items.map(({ id }) => {
                      const active = (section ?? "appearance") === id;
                      return (
                        <TabsPrimitive.Trigger
                          key={id}
                          value={id}
                          className="relative flex h-8 items-center gap-2 rounded-lg px-2 text-sm text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=active]:text-foreground"
                        >
                          {active && <ActivePill layoutId="settings-nav-pill" variant="nav" />}
                          <span className="relative z-10 flex items-center gap-2">
                            {t.appSettings.sections[id]}
                          </span>
                        </TabsPrimitive.Trigger>
                      );
                    })}
                  </div>
                ))}
              </TabsPrimitive.List>
            </LayoutGroup>
          </nav>
          <ScrollArea className="h-full">
            <div className="px-7 pt-5 pb-8">
              <TabsPrimitive.Content value="appearance" className="outline-none">
                <motion.div {...tabPanelTransition}>
                  <Appearance />
                </motion.div>
              </TabsPrimitive.Content>
              <TabsPrimitive.Content value="help" className="outline-none">
                <motion.div {...tabPanelTransition}>
                  <HelpSection />
                </motion.div>
              </TabsPrimitive.Content>
              <TabsPrimitive.Content value="accounts" className="outline-none">
                <motion.div {...tabPanelTransition}>
                  <PageTitle title={t.accounts.title} hint={t.accounts.subtitle} />
                  <BrixellCard className="mb-2" />
                  <CountingSwitch className="mb-4" />
                  <AccountsList />
                  <p className="mt-3 text-xs text-muted-foreground">{t.accounts.privacy}</p>
                </motion.div>
              </TabsPrimitive.Content>
              <TabsPrimitive.Content value="costs" className="outline-none">
                <motion.div {...tabPanelTransition}>
                  <CostSection />
                </motion.div>
              </TabsPrimitive.Content>
              <TabsPrimitive.Content value="hub" className="outline-none">
                <motion.div {...tabPanelTransition}>
                  <HubSection />
                </motion.div>
              </TabsPrimitive.Content>
              <TabsPrimitive.Content value="erp" className="outline-none">
                <motion.div {...tabPanelTransition}>
                  <PageTitle title={t.erp.connect.title} hint={t.erp.connect.hint} />
                  <ErpSettings />
                </motion.div>
              </TabsPrimitive.Content>
              <TabsPrimitive.Content value="about" className="outline-none">
                <motion.div {...tabPanelTransition} className="flex flex-col gap-4">
                  <PageTitle title={t.appSettings.sections.about} />
                  <AboutCard />
                  <UpdatesCard />
                  <Button
                    variant="outline"
                    className="self-start"
                    onClick={() => {
                      onSectionChange(null);
                      startLesson();
                    }}
                  >
                    {t.lesson.replay}
                  </Button>
                </motion.div>
              </TabsPrimitive.Content>
            </div>
          </ScrollArea>
        </TabsPrimitive.Root>
      </DialogContent>
    </Dialog>
  );
}

function PageTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <header className="mb-4 pr-8">
      <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">{title}</h3>
      {hint && <DialogDescription className="mt-0.5">{hint}</DialogDescription>}
    </header>
  );
}

const THEMES: { id: ThemePreference }[] = [
  { id: "system" },
  { id: "light" },
  { id: "dark" },
];

const SPOOL_STYLES: SpoolStyle[] = ["perforated", "classic"];

const EFFECTS = ["auto", "full", "light"] as const;

/** Radix lists take no empty value. */
const SYSTEM = "system";

function Appearance() {
  const theme = useTheme();
  const spool = useSpoolStyle();
  const brixMotion = useCelebrationPrefs();
  const effects = useEffects();
  const plateSetup = usePlateSetupOffered();
  return (
    <div className="flex flex-col gap-6">
      <LanguageSetting />
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <Row>
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{t.plateSetup.setting}</p>
            <p className="text-xs text-pretty text-muted-foreground">{t.plateSetup.settingHint}</p>
          </div>
          <Switch aria-label={t.plateSetup.setting} checked={plateSetup} onCheckedChange={setPlateSetupOffered} />
        </Row>
      </div>
      <div>
        <PageTitle title={t.theme.title} hint={t.theme.hint} />
        <RadioGroup aria-label={t.theme.title} value={theme.preference} onValueChange={(v) => theme.setPreference(v as ThemePreference)} className="grid-cols-3 gap-3">
          {THEMES.map(({ id }) => (
            <RadioCard key={id} value={id} className="gap-2 p-2">
              <ThemePreview kind={id} />
              <span className="flex items-center gap-1.5 px-1 pb-0.5 text-sm font-medium">
                {t.theme[id]}
              </span>
            </RadioCard>
          ))}
        </RadioGroup>
      </div>

      <div>
        <PageTitle title={t.effects.title} hint={t.effects.hint} />
        <RadioGroup aria-label={t.effects.title} value={effects.preference} onValueChange={(v) => effects.setPreference(v as EffectsPreference)} className="grid-cols-3 gap-3">
          {EFFECTS.map((id) => (
            <RadioCard key={id} value={id} className="gap-1 p-3">
              <span className="text-sm font-medium">{t.effects[id].label}</span>
              <span className="text-xs text-pretty text-muted-foreground">{t.effects[id].detail}</span>
            </RadioCard>
          ))}
        </RadioGroup>
        <div className="mt-3 overflow-hidden rounded-2xl border border-border bg-card">
          <Row>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{t.effects.edges}</p>
              <p className="text-xs text-muted-foreground">{t.effects.edgesHint}</p>
            </div>
            <Switch aria-label={t.effects.edges} checked={effects.glassEdges} onCheckedChange={effects.setGlassEdges} />
          </Row>
        </div>
      </div>

      <div>
        <PageTitle title={t.spoolStyle.title} hint={t.spoolStyle.hint} />
        <RadioGroup aria-label={t.spoolStyle.title} value={spool.style} onValueChange={(v) => spool.setStyle(v as SpoolStyle)} className="grid-cols-2 gap-3">
          {SPOOL_STYLES.map((id) => (
            <RadioCard key={id} value={id} className="gap-2 p-3">
              <div className="flex h-28 w-full items-center justify-center rounded-lg bg-muted/60">
                <FilamentSpool
                  spoolStyle={id}
                  color={[37, 99, 235]}
                  material="PLA"
                  loaded
                  remainingGrams={760}
                  capacityGrams={1000}
                  size={92}
                  interactive
                />
              </div>
              <span className="px-1 pb-0.5 text-sm font-medium">{t.spoolStyle[id]}</span>
            </RadioCard>
          ))}
        </RadioGroup>
      </div>

      <div>
        <PageTitle title={t.brixMotion.title} hint={t.brixMotion.hint} />
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          <Row>
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">{t.brixMotion.celebration}</p>
              <p className="text-xs text-muted-foreground">{t.brixMotion.celebrationHint}</p>
            </div>
            <Switch
              aria-label={t.brixMotion.celebration}
              checked={brixMotion.celebrationEnabled}
              onCheckedChange={brixMotion.setCelebrationEnabled}
            />
          </Row>
          <Row>
            <div className={cn("min-w-0 transition-opacity", !brixMotion.celebrationEnabled && "opacity-50")}>
              <p className="text-sm font-medium text-foreground">{t.brixMotion.windowShake}</p>
              <p className="text-xs text-muted-foreground">{t.brixMotion.windowShakeHint}</p>
            </div>
            <Switch
              aria-label={t.brixMotion.windowShake}
              checked={brixMotion.windowShakeEnabled}
              disabled={!brixMotion.celebrationEnabled}
              onCheckedChange={brixMotion.setWindowShakeEnabled}
            />
          </Row>
        </div>
      </div>
    </div>
  );
}

/** What Brix does on his own, each with its switch, for whoever only wants the slicer. */
function HelpSection() {
  const on = useHelpSwitches();
  const [sites, setSites] = useState(trustedSites);
  const row = (key: "all" | (typeof HELPS)[number] | "filament" | "bed", disabled = false) => (
    <Row key={key} className="py-2.5">
      <div className={cn("min-w-0 transition-opacity", disabled && "opacity-50")}>
        <p className="text-sm font-medium">{t.help[key]}</p>
        <p className="text-xs text-pretty text-muted-foreground">{t.help[`${key}Hint`]}</p>
      </div>
      <Switch aria-label={t.help[key]} checked={on[key] && !disabled} disabled={disabled} onCheckedChange={(v) => setHelp(key, v)} />
    </Row>
  );
  const group = "divide-y divide-border overflow-hidden rounded-3xl bg-foreground/[0.04]";
  return (
    <>
      <PageTitle title={t.help.title} hint={t.help.hint} />
      <div className={group}>{row("all")}</div>
      <div className={cn(group, "mt-4")}>{HELPS.map((key) => row(key, !on.all))}</div>
      <div className="mt-6">
        <PageTitle title={t.help.checksTitle} hint={t.help.checksHint} />
        <div className={group}>
          {row("filament")}
          {row("bed")}
        </div>
      </div>
      <div className="mt-6">
        <PageTitle title={t.learn.learnedTitle} hint={t.learn.learnedHint} />
        <LearnedSection />
      </div>
      {sites.length > 0 && (
        <div className="mt-6">
          <PageTitle title={t.links.sites} hint={t.links.sitesHint} />
          <div className={group}>
            <Row>
              <p className="min-w-0 text-sm break-words">{formatList(sites)}</p>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 rounded-full"
                onClick={() => {
                  forgetSites();
                  setSites([]);
                }}
              >
                {t.links.forget}
              </Button>
            </Row>
          </div>
        </div>
      )}
    </>
  );
}

/** A tiny window drawn with the theme's own tokens. */
export function ThemePreview({ kind }: { kind: ThemePreference }) {
  const pane = (dark: boolean) => (
    <div className={cn("flex h-full flex-1 gap-1 p-1.5", dark ? "dark bg-background" : "light bg-background")}>
      <div className="w-1/3 rounded-sm bg-sidebar ring-1 ring-border" />
      <div className="flex flex-1 flex-col gap-1">
        <div className="h-1.5 w-2/3 rounded-full bg-foreground/60" />
        <div className="h-1.5 w-1/2 rounded-full bg-muted-foreground/40" />
        <div className="mt-auto h-2.5 w-1/3 self-end rounded-full bg-primary" />
      </div>
    </div>
  );
  return (
    <div className="flex aspect-[16/10] w-full overflow-hidden rounded-lg ring-1 ring-border-strong">
      {kind === "system" ? (
        <>
          {pane(false)}
          {pane(true)}
        </>
      ) : (
        pane(kind === "dark")
      )}
    </div>
  );
}

function Row({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex min-h-12 items-center justify-between gap-4 px-4 py-2", className)}>{children}</div>;
}

/** The language of the app, and where to fix a bad translation. */
function LanguageSetting() {
  const { locale, choice, setLocale } = useLocale();
  return (
    <div>
      <PageTitle title={t.language.title} hint={t.language.hint} />
      <Select value={choice ?? SYSTEM} onValueChange={(v) => void setLocale(v === SYSTEM ? null : (v as LocaleId)).catch(() => toast.error(t.language.failed))}>
        <SelectTrigger aria-label={t.language.title} className="max-w-72">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={SYSTEM}>{t.language.system}</SelectItem>
          {LOCALES.map(({ id, label }) => (
            <SelectItem key={id} value={id} lang={id}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {locale !== "pt-BR" && (
        <p className="mt-2 text-xs text-pretty text-muted-foreground">
          {t.language.help}{" "}
          <button type="button" className="rounded font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring" onClick={() => void api.openTranslationHelp().catch((e) => toast.error(errorMessage(asAppError(e))))}>
            {t.language.helpLink}
          </button>
        </p>
      )}
    </div>
  );
}

function CostSection() {
  const { state, actions } = useSlicer();
  const { currency, setCurrency } = useCurrency();
  const symbol = currencySymbol(currency);
  const cost = state.cost;
  const set = (patch: Partial<CostInputs>) => actions.setCost({ ...cost, ...patch });
  const field = (label: string, node: React.ReactNode) => (
    <Row key={label}>
      <span className="text-sm">{label}</span>
      <div className="w-36 shrink-0">{node}</div>
    </Row>
  );
  return (
    <>
      <PageTitle title={t.appSettings.costTitle} hint={t.appSettings.costHint} />
      <div className="mb-4 overflow-hidden rounded-3xl bg-foreground/[0.04]">
        {field(
          t.appSettings.currency,
          <Select
            value={currency}
            onValueChange={(v) => {
              // Untouched starting prices follow the currency; anything the person typed stays.
              const untouched = isStartingCost(cost);
              setCurrency(v as Currency);
              actions.setCost(untouched ? startingCost(v as Currency) : cost);
            }}
          >
            <SelectTrigger aria-label={t.appSettings.currency}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CURRENCIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {c} ({currencySymbol(c)})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>,
        )}
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-3xl bg-foreground/[0.04]">
        {Array.from({ length: ACE_SLOTS }, (_, i) =>
          field(
            t.appSettings.pricePerKg(i + 1),
            <NumberField
              label={t.appSettings.pricePerKg(i + 1)}
              hideLabel
              unit={symbol}
              min={0}
              value={cost.pricePerKg[i] ?? cost.pricePerKg[0] ?? 0}
              onCommit={(v) => {
                const pricePerKg = Array.from({ length: ACE_SLOTS }, (_, j) => cost.pricePerKg[j] ?? 0);
                pricePerKg[i] = v;
                set({ pricePerKg });
              }}
            />,
          ),
        )}
      </div>
      <div className="mt-4 divide-y divide-border overflow-hidden rounded-3xl bg-foreground/[0.04]">
        {field(t.appSettings.printerWatts, <NumberField label={t.appSettings.printerWatts} hideLabel unit="W" min={0} value={cost.printerWatts} onCommit={(v) => set({ printerWatts: v })} />)}
        {field(t.appSettings.energyPrice, <NumberField label={t.appSettings.energyPrice} hideLabel unit={symbol} min={0} value={cost.energyPriceKwh} onCommit={(v) => set({ energyPriceKwh: v })} />)}
        {field(t.appSettings.printerPrice, <NumberField label={t.appSettings.printerPrice} hideLabel unit={symbol} min={0} value={cost.printerPrice} onCommit={(v) => set({ printerPrice: v })} />)}
        {field(t.appSettings.lifetime, <NumberField label={t.appSettings.lifetime} hideLabel unit="h" min={1} value={cost.printerLifetimeHours} onCommit={(v) => set({ printerLifetimeHours: v })} />)}
        {field(
          t.appSettings.failureRate,
          <NumberField label={t.appSettings.failureRate} hideLabel unit="%" min={0} max={90} digits={1} value={cost.failureRate * 100} onCommit={(v) => set({ failureRate: v / 100 })} />,
        )}
      </div>
    </>
  );
}

function formatMb(bytes: number): string {
  return `${formatNumber(bytes / (1024 * 1024), 1)} MB`;
}

function HubSection() {
  const { tokenStatus } = useHub();
  const [busy, setBusy] = useState(false);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const desktop = inDesktopApp();

  useEffect(() => {
    if (!desktop) return;
    let live = true;
    void hubApi.cacheStats().then((stats) => live && setCacheStats(stats)).catch(() => {});
    return () => {
      live = false;
    };
  }, [desktop]);

  const sourceLabel =
    tokenStatus.source === "builtin"
      ? t.appSettings.hubSourceBuiltin
      : tokenStatus.source === "env"
        ? t.appSettings.hubSourceEnv
        : t.appSettings.hubSourceNone;

  const testToken = async () => {
    setBusy(true);
    try {
      await hubApi.testToken();
      toast.success(t.appSettings.hubTokenValid);
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  const clearCache = async () => {
    const choice = await confirm({
      title: t.warnings.clearCacheTitle,
      description: t.warnings.clearCacheDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "clear", label: t.warnings.clearCacheConfirm, variant: "destructive" },
      ],
    });
    if (choice !== "clear") return;
    setBusy(true);
    try {
      setCacheStats(await hubApi.clearCache());
      toast.success(t.appSettings.hubCacheCleared);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageTitle title={t.appSettings.hubTitle} hint={t.appSettings.hubHint} />
      <div className="divide-y divide-border overflow-hidden rounded-3xl bg-foreground/[0.04]">
        <Row>
          <span className="text-sm">{t.appSettings.hubStatusLabel}</span>
          <span className={tokenStatus.configured ? "text-xs font-medium text-success" : "text-xs text-muted-foreground"}>
            {sourceLabel}
          </span>
        </Row>
        <Row className="justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!desktop || busy || !tokenStatus.configured} onClick={() => void testToken()}>
            {t.appSettings.hubTestToken}
          </Button>
        </Row>
      </div>

      <div className="mt-6">
        <PageTitle title={t.appSettings.hubCacheTitle} hint={t.appSettings.hubCacheHint} />
        <div className="divide-y divide-border overflow-hidden rounded-3xl bg-foreground/[0.04]">
          <Row>
            <span className="text-sm text-muted-foreground tabular-nums">
              {cacheStats
                ? t.appSettings.hubCacheSize(cacheStats.cachedModelCount, formatMb(cacheStats.fileBytes + cacheStats.thumbBytes + cacheStats.metaBytes))
                : desktop
                  ? t.about.loading
                  : t.about.unavailable}
            </span>
            <Button variant="outline" size="sm" disabled={!desktop || busy} onClick={() => void clearCache()}>
              {t.appSettings.hubClearCache}
            </Button>
          </Row>
        </div>
      </div>
    </>
  );
}
