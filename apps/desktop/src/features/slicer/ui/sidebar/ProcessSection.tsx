import {
  Activity,
  ArrowDownToLine,
  BookmarkPlus,
  Box,
  Cable,
  ChevronRight,
  ChevronsUp,
  CircleSlash,
  Disc3,
  Droplets,
  FileCode2,
  Frame,
  Gauge,
  GitCompareArrows,
  Grid2X2,
  Grid3x3,
  Heater,
  Layers,
  Layers3,
  Magnet,
  Move,
  MoveHorizontal,
  PanelTop,
  Ruler,
  Search,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Spline,
  SquareSquare,
  TowerControl,
  Trash2,
  TreePine,
  TriangleRight,
  Wrench,
  Zap,
} from "lucide-react";
import { LayoutGroup, motion } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioCard, RadioDot, RadioGroup } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Hint } from "@/components/ui/tooltip";
import { ActivePill, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { settingGroupLabels, settingPageLabels, settingPageShort, settingTexts, strengthLabels, t } from "@/i18n";
import { formatNumber } from "@/lib/format";
import { useHelpSwitches } from "@/lib/helpPrefs";
import { tabPanelTransition } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { foldText } from "@/lib/text";
import { api, asAppError } from "../../api";
import { errorMessage } from "../../errors";
import { OVERHANG_ROW, settingHome, settingPages, settingUse, type SettingPage } from "../../settingsLayout";
import { ADHESION_CHOICES, isRecommended, matchChoice, presetKind, qualityLevels, SUPPORT_CHOICES, type Choice } from "../../simple";
import { openGuide } from "../../guide/ask";
import { useSlicer } from "../../SlicerContext";
import { changedOverrides, currentStrength, effectiveValues } from "../../state";
import type { SettingDef, SettingValue } from "../../types";
import { CompareProfiles } from "../CompareProfiles";
import { NumberField } from "../NumberField";
import { OBJECT_SETTINGS } from "../ObjectExtras";
import { deleteProfile, saveProfile } from "../profiles";
import { Section } from "./Section";
import { ResetButton, SettingRow } from "./SettingRow";

export function ProcessSection() {
  const { state, dispatch } = useSlicer();
  if (!state.setup) return null;
  const advanced = state.level === "advanced";
  return (
    <Section
      title={t.sidebar.process}
      icon={Layers3}
      lesson="process"
      className="border-b-0"
      aside={
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t.sidebar.advancedSwitch}
          <Switch checked={advanced} onCheckedChange={(on) => dispatch({ type: "setLevel", level: on ? "advanced" : "simple" })} />
        </label>
      }
    >
      <motion.div key={advanced ? "advanced" : "simple"} {...tabPanelTransition}>
        {advanced ? <AdvancedProcess /> : <SimpleProcess />}
      </motion.div>
    </Section>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="px-0.5 text-[13px] font-semibold tracking-[-0.01em] text-foreground">{children}</h3>;
}

const CHOICE_ICONS: Record<string, typeof Shield> = {
  none: CircleSlash,
  auto: Sparkles,
  everywhere: Layers,
  brim: Shield,
  raft: Layers3,
};

function SimpleProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const brixHelps = useHelpSwitches().all;
  const values = effectiveValues(state);
  const levels = qualityLevels(setup.processes, setup.machine.nozzleDiameter, setup.defaultProcess);
  const current = levels.findIndex((l) => l.process.name === state.process);
  const strength = currentStrength(values, setup.strengths);
  const strengthIds = Object.keys(setup.strengths[0]?.values ?? {});
  const extremeAsIs = levels[current]?.level === "extreme" && !strengthIds.some((id) => id in state.overrides);
  const apply = (values: Record<string, SettingValue>) => dispatch({ type: "setOverrides", values });
  // Makers' presets seldom match one of our choices: that is not a change the person made.
  const changed = changedOverrides(state);
  const ownPreset = setup.processes.find((p) => p.name === state.process)?.user ?? false;
  const touched = (ids: string[]) => ownPreset || ids.some((id) => id in changed);

  const layerMm = Number(values.layer_height ?? 0.2);
  const wallLoops = values.wall_loops ?? 2;
  const infillPct = values.sparse_infill_density ?? 15;

  return (
    <div className="flex flex-col gap-6 pt-1">
      {brixHelps && (
        <div className="flex flex-col gap-1.5">
          <Button
            variant="outline"
            disabled={state.objects.length === 0 || state.slice.status === "slicing"}
            onClick={() => {
              dispatch({ type: "setView", view: "prepare" });
              openGuide();
            }}
          >
            <Sparkles />
            {t.guide.open}
          </Button>
          <p className="text-center text-xs text-muted-foreground">{t.guide.openHint}</p>
        </div>
      )}

      {/* Read-only Live Recipe Summary bar (zero textboxes) */}
      <dl className="grid grid-cols-3 rounded-2xl bg-foreground/[0.045] py-3 text-center">
        <div className="px-1.5">
          <dt className="text-[10px] text-muted-foreground">{t.simple.layer}</dt>
          <dd className="font-num text-[17px] font-semibold tracking-[-0.02em] text-foreground">{formatNumber(Number.isFinite(layerMm) ? layerMm : 0.2, 2)} mm</dd>
        </div>
        <div className="px-1.5">
          <dt className="text-[10px] text-muted-foreground">{t.simple.walls}</dt>
          <dd className="font-num text-[17px] font-semibold tracking-[-0.02em] text-foreground">{String(wallLoops)}×</dd>
        </div>
        <div className="px-1.5">
          <dt className="text-[10px] text-muted-foreground">{t.simple.infill}</dt>
          <dd className="font-num text-[17px] font-semibold tracking-[-0.02em] text-foreground">{String(infillPct)}%</dd>
        </div>
      </dl>

      <div className="flex flex-col gap-2">
        <Heading>{t.simple.quality}</Heading>
        <LayoutGroup id="quality-segment">
          <RadioGroup
            aria-label={t.simple.quality}
            value={current >= 0 ? levels[current]!.process.name : ""}
            onValueChange={(process) => dispatch({ type: "setProcess", process, level: true })}
            className="grid-cols-3 gap-1 rounded-[20px] bg-foreground/[0.045] p-1"
          >
            {levels.map(({ level, process }, i) => (
              <RadioCard
                key={level}
                value={process.name}
                className={cn(
                  "items-center gap-1 rounded-2xl bg-transparent px-1 py-2.5 hover:bg-foreground/[0.05] data-[state=checked]:bg-transparent",
                  level === "extreme" && "col-span-3",
                )}
              >
                {current === i && <ActivePill layoutId="quality-active-pill" variant="segment" className="rounded-2xl" />}
                <span className={cn("relative z-10 flex items-center", level === "extreme" ? "gap-2" : "flex-col gap-1")}>
                  {level === "extreme" ? (
                    <Zap aria-hidden="true" className="size-3.5" />
                  ) : (
                    <LayerGlyph lines={i + (levels[0]?.level === "extreme" ? 1 : 2)} />
                  )}
                  <span className="text-[13px] font-medium">{t.simple.qualityLevels[level]?.label}</span>
                  <span className="font-num text-[10px] text-muted-foreground">{formatNumber(process.layerHeight, 2)} mm</span>
                </span>
              </RadioCard>
            ))}
          </RadioGroup>
        </LayoutGroup>
        <p className="text-xs text-pretty text-muted-foreground">
          {current >= 0
            ? `${t.simple.qualityLevels[levels[current]!.level]?.detail} ${t.simple.perLayer(formatNumber(layerMm, 2))}`
            : t.simple.qualityHint}
        </p>
      </div>

      {setup.strengths.length > 0 && (
        <div className="flex flex-col gap-2">
          <Heading>{t.simple.strength}</Heading>
          <RadioGroup
            aria-label={t.simple.strength}
            value={strength ?? ""}
            onValueChange={(id) => {
              const s = setup.strengths.find((x) => x.id === id);
              if (s) apply(s.values);
            }}
            className="grid-cols-2"
          >
            {setup.strengths.map((s, i) => {
              const walls = s.values.wall_loops;
              const infill = s.values.sparse_infill_density;
              return (
                <RadioCard key={s.id} value={s.id} className="gap-1 rounded-2xl p-3">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-foreground/90 group-data-[state=checked]/radio:text-foreground">
                      {strengthLabels[s.id].label}
                    </span>
                    <RadioDot />
                  </span>
                  <span aria-hidden="true" className="my-1 flex gap-0.5">
                    {setup.strengths.map((_, j) => (
                      <span
                        key={j}
                        className={cn(
                          "h-[3px] flex-1 rounded-full transition-colors",
                          j <= i ? "bg-foreground/30 group-data-[state=checked]/radio:bg-foreground/75" : "bg-foreground/10",
                        )}
                      />
                    ))}
                  </span>
                  {(walls !== undefined || infill !== undefined) && (
                    <span className="font-num text-[11px] font-medium text-muted-foreground group-data-[state=checked]/radio:text-foreground/85">
                      {walls !== undefined ? `${t.simple.walls}: ${String(walls)}` : ""}
                      {walls !== undefined && infill !== undefined ? " · " : ""}
                      {infill !== undefined ? `${String(infill)}%` : ""}
                    </span>
                  )}
                  <span className="text-xs leading-snug text-muted-foreground">{strengthLabels[s.id].detail}</span>
                </RadioCard>
              );
            })}
          </RadioGroup>
          {strength === null &&
            (extremeAsIs ? (
              <p className="text-xs text-pretty text-muted-foreground">{t.simple.extremeStrength}</p>
            ) : (
              <CustomNote touched={touched(strengthIds)} />
            ))}
        </div>
      )}

      <ChoiceGroup title={t.simple.support} choices={SUPPORT_CHOICES} texts={t.simple.supportOptions} values={values} touched={touched} onPick={apply} />
      <ChoiceGroup title={t.simple.adhesion} choices={ADHESION_CHOICES} texts={t.simple.adhesionOptions} values={values} touched={touched} onPick={apply} />
    </div>
  );
}

function ChoiceGroup({
  title,
  choices,
  texts,
  values,
  touched,
  onPick,
}: {
  title: string;
  choices: Choice[];
  texts: Record<string, { label: string; detail: string }>;
  values: Record<string, SettingValue>;
  touched: (ids: string[]) => boolean;
  onPick: (values: Record<string, SettingValue>) => void;
}) {
  const picked = matchChoice(values, choices);
  return (
    <div className="flex flex-col gap-2">
      <Heading>{title}</Heading>
      <RadioGroup
        aria-label={title}
        value={picked ?? ""}
        onValueChange={(id) => {
          const c = choices.find((x) => x.id === id);
          if (c) onPick(c.values);
        }}
        className="gap-0.5 rounded-[20px] bg-foreground/[0.045] p-1"
      >
        {choices.map((c) => {
          const Icon = CHOICE_ICONS[c.id] ?? ShieldCheck;
          return (
            <RadioCard key={c.id} value={c.id} className="flex-row items-center gap-3 rounded-2xl bg-transparent px-3 py-2.5">
              <Icon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground transition-colors group-data-[state=checked]/radio:text-foreground"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-[13px] font-medium text-foreground/90 group-data-[state=checked]/radio:text-foreground">
                  {texts[c.id]?.label ?? c.id}
                </span>
                <span className="text-xs leading-snug text-muted-foreground">{texts[c.id]?.detail ?? ""}</span>
              </span>
              <RadioDot />
            </RadioCard>
          );
        })}
      </RadioGroup>
      {picked === null && <CustomNote touched={touched(choices.flatMap((c) => Object.keys(c.values)))} />}
    </div>
  );
}

/** Why no choice is marked: the person changed it, or the printer's maker has a value of its own. */
function CustomNote({ touched }: { touched: boolean }) {
  return <p className={cn("text-xs", touched ? "text-warning" : "text-muted-foreground")}>{touched ? t.simple.custom : t.simple.makers}</p>;
}

function LayerGlyph({ lines }: { lines: number }) {
  const gap = 14 / lines;
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true" className="text-muted-foreground group-data-[state=checked]/radio:text-foreground">
      {Array.from({ length: lines }, (_, i) => (
        <rect key={i} x="1" y={1 + i * gap} width="16" height={Math.max(0.8, gap - 1)} rx="0.6" fill="currentColor" opacity={0.5 + i / (2 * lines)} />
      ))}
    </svg>
  );
}

const PAGE_ICONS: Record<SettingPage, typeof Sparkles> = {
  quality: Sparkles,
  strength: Grid2X2,
  speed: Gauge,
  support: Shield,
  others: Wrench,
};

const GROUP_ICONS: Record<string, typeof Sparkles> = {
  layerHeight: Layers,
  lineWidth: MoveHorizontal,
  seam: Spline,
  precision: Ruler,
  ironing: Heater,
  wallGenerator: Frame,
  bridging: Cable,
  overhangs: TriangleRight,
  walls: SquareSquare,
  shells: PanelTop,
  infill: Grid3x3,
  advanced: SlidersHorizontal,
  firstLayerSpeed: ArrowDownToLine,
  otherLayersSpeed: Gauge,
  travelSpeed: Move,
  acceleration: ChevronsUp,
  jerk: Activity,
  support: Shield,
  raft: Layers3,
  supportFilament: Disc3,
  treeSupport: TreePine,
  bedAdhesion: Magnet,
  primeTower: TowerControl,
  flush: Droplets,
  specialMode: Sparkles,
  gcodeOutput: FileCode2,
  more: Wrench,
};

type Scope = "global" | "objects";

/** Every setting, on the pages and in the groups and order of Bambu Studio, for the whole plate or for one part. */
function AdvancedProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const [wanted, setScope] = useState<Scope>("global");
  const [page, setPage] = useState<SettingPage>("quality");
  const pageTabs = useRef<HTMLDivElement>(null);
  const tabsTop = useRef<number | null>(null);
  // A page opens at its start: scrolled down, the last one would leave this one halfway.
  const openPage = (next: string) => {
    tabsTop.current = pageTabs.current?.firstElementChild?.getBoundingClientRect().top ?? null;
    setPage(next as SettingPage);
  };
  useLayoutEffect(() => {
    const el = pageTabs.current;
    if (!el || tabsTop.current === null) return;
    if (el.getBoundingClientRect().top < tabsTop.current - 1) el.scrollIntoView({ block: "start" });
    tabsTop.current = null;
  }, [page]);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [comparing, setComparing] = useState(false);
  const preset = setup.processes.find((p) => p.name === state.process);
  const processes = [...setup.processes].sort((a, b) => b.layerHeight - a.layerHeight || Number(isRecommended(b)) - Number(isRecommended(a)));
  const isChanged = (id: string) => id in state.overrides && preset?.values[id] !== state.overrides[id];
  const changed = Object.keys(state.overrides).filter(isChanged).length;

  // Objects: the parts picked on the plate or in the list get the values.
  const scope: Scope = state.objects.length > 0 ? wanted : "global";
  const picked = state.objects.filter((o) => state.selection.includes(o.id));
  const first = picked[0];
  const own: Record<string, SettingValue> = first?.settings ?? {};
  const plate = effectiveValues(state);
  const values = scope === "global" ? plate : { ...plate, ...own };
  const isModified = scope === "global" ? isChanged : (id: string) => id in own;
  const defs = scope === "global" ? setup.settings : first ? setup.settings.filter((d) => OBJECT_SETTINGS.has(d.id)) : [];

  const change = (id: string, value: SettingValue) => {
    if (scope === "global") return dispatch({ type: "setOverride", id, value });
    for (const o of picked) dispatch({ type: "setObjectExtras", id: o.id, extras: { settings: { ...o.settings, [id]: value } } });
  };
  const reset = (id: string) => {
    if (scope === "global") return dispatch({ type: "clearOverride", id });
    for (const o of picked) {
      const rest = Object.entries(o.settings ?? {}).filter(([key]) => key !== id);
      dispatch({ type: "setObjectExtras", id: o.id, extras: { settings: Object.fromEntries(rest) } });
    }
  };

  const pages = settingPages(defs, setup.machine.multiMaterial);
  const shownPage = pages.some((p) => p.page === page) ? page : pages[0]?.page;
  const found = searchSettings(defs, query);
  const resetLabel = scope === "global" ? t.sidebar.reset : t.sidebar.backToGlobal;
  const row = (def: SettingDef, inGroup = true) => (
    <SettingRow
      key={def.id}
      def={def}
      value={values[def.id]}
      values={values}
      use={settingUse(def.id, values)}
      modified={isModified(def.id)}
      inGroup={inGroup}
      resetLabel={resetLabel}
      onChange={(value) => change(def.id, value)}
      onReset={() => reset(def.id)}
    />
  );
  const closeSearch = () => {
    setSearching(false);
    setQuery("");
  };

  return (
    <div className="flex flex-col gap-3 pt-1">
      <div className="flex items-center gap-1">
        <Tabs value={scope} onValueChange={(v) => setScope(v as Scope)} className="min-w-0 flex-1">
          <TabsList aria-label={t.sidebar.scope} className="grid w-full max-w-52 grid-cols-2">
            <TabsTrigger value="global">{t.sidebar.scopeGlobal}</TabsTrigger>
            <TabsTrigger value="objects" disabled={state.objects.length === 0}>
              {t.sidebar.scopeObjects}
              {state.objects.some((o) => Object.keys(o.settings ?? {}).length > 0) && <span aria-hidden="true" className="size-1.5 rounded-full bg-primary dark:bg-ring" />}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Hint label={t.profiles.compare}>
          <Button variant="ghost" size="icon-sm" aria-label={t.profiles.compare} onClick={() => setComparing(true)}>
            <GitCompareArrows />
          </Button>
        </Hint>
        <Hint label={t.sidebar.findSetting}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t.sidebar.findSetting}
            aria-expanded={searching}
            className={cn(searching && "bg-accent text-foreground")}
            onClick={() => (searching ? closeSearch() : setSearching(true))}
          >
            <Search />
          </Button>
        </Hint>
        <CompareProfiles open={comparing} kind="process" first={state.process} names={processes.map((p) => p.name)} onClose={() => setComparing(false)} />
      </div>

      {searching && (
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeSearch();
            }}
            placeholder={t.sidebar.searchSettings}
            aria-label={t.sidebar.searchSettings}
            className="h-9 rounded-full pl-9 text-[13px]"
          />
        </div>
      )}

      {scope === "global" ? (
        <div className="flex flex-col gap-1.5">
          <span id="preset-label" className="sr-only">
            {t.sidebar.preset}
          </span>
          <Select value={state.process} onValueChange={(process) => dispatch({ type: "setProcess", process })}>
            <SelectTrigger aria-labelledby="preset-label" className={cn(changed > 0 && "font-semibold")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {processes.map((p) => (
                <SelectItem key={p.name} value={p.name}>
                  {p.user ? p.name : `${formatNumber(p.layerHeight, 2)} mm · ${t.profiles.presetKinds[presetKind(p)] ?? presetKind(p)}`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(changed > 0 || preset?.user) && (
            <div className="flex min-h-6 items-center justify-between gap-2">
              <span className="text-xs text-primary dark:text-ring">{changed > 0 && t.profiles.changed(changed)}</span>
              {changed > 0 ? <SavePreset /> : <DeletePreset name={state.process} />}
            </div>
          )}
        </div>
      ) : (
        <PartPicker />
      )}

      {query.trim() ? (
        <div className="flex flex-col">
          {found.length === 0 && <p className="py-3 text-xs text-muted-foreground">{t.sidebar.noSettingFound}</p>}
          {found.map((def) => {
            const home = settingHome(def.id);
            return (
              <div key={def.id} className="mb-2 rounded-2xl bg-foreground/[0.045] px-3 py-2">
                <p className="text-2xs text-muted-foreground">
                  {settingPageLabels[home.page]}, {settingGroupLabels[home.group]}
                </p>
                {row(def, false)}
              </div>
            );
          })}
        </div>
      ) : (
        <Tabs ref={pageTabs} value={shownPage} onValueChange={openPage} className="scroll-mt-12">
          {/* Stays in reach while the page scrolls, under the header of the block. */}
          <div className="sticky top-12 z-[9] -mx-1 bg-popover px-1 pb-1">
            <TabsList aria-label={t.sidebar.process} className="flex h-auto w-full rounded-2xl">
              {pages.map(({ page: id, groups }) => {
                const Icon = PAGE_ICONS[id];
                const dirty = groups.some((g) => g.defs.some((d) => isModified(d.id)));
                return (
                  <TabsTrigger key={id} value={id} aria-label={settingPageLabels[id]} title={settingPageLabels[id]} className="h-12! min-w-0 flex-auto rounded-[14px]! px-1! text-[10.5px]">
                    <span className="flex min-w-0 flex-col items-center gap-0.5">
                      <Icon aria-hidden="true" className="size-4" />
                      <span className="max-w-full truncate">{settingPageShort[id]}</span>
                    </span>
                    {dirty && <span aria-hidden="true" className="absolute -top-0.5 right-0 size-1.5 rounded-full bg-primary dark:bg-ring" />}
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </div>
          {pages.map(({ page: id, groups }) => (
            <TabsContent key={id} value={id} className="flex flex-col gap-2 pt-2 outline-none">
              {groups.map((g) => {
                const Icon = GROUP_ICONS[g.id] ?? Wrench;
                const lines = g.defs.filter((d) => settingUse(d.id, values).state !== "hidden");
                if (lines.length === 0) return null;
                const overhangs = lines.filter((d) => OVERHANG_IDS.has(d.id));
                return (
                  <Collapsible key={g.id} defaultOpen className="rounded-2xl bg-foreground/[0.045] px-3">
                    <CollapsibleTrigger className="group flex h-11 w-full items-center gap-2 rounded-lg text-left">
                      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{settingGroupLabels[g.id]}</span>
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-90" />
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="flex flex-col gap-0.5 pb-3">
                        {lines.map((def) =>
                          !OVERHANG_IDS.has(def.id) ? (
                            row(def)
                          ) : def === overhangs[0] ? (
                            <OverhangRow key="overhangs" defs={overhangs} values={values} isModified={isModified} resetLabel={resetLabel} onChange={change} onReset={reset} />
                          ) : null,
                        )}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                );
              })}
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  );
}

const OVERHANG_IDS: ReadonlySet<string> = new Set(OVERHANG_ROW.map((o) => o.id));

/** The five speeds by how much of the line is in the air, side by side as in Bambu Studio. */
function OverhangRow({
  defs,
  values,
  isModified,
  resetLabel,
  onChange,
  onReset,
}: {
  defs: SettingDef[];
  values: Record<string, SettingValue>;
  isModified: (id: string) => boolean;
  resetLabel: string;
  onChange: (id: string, value: SettingValue) => void;
  onReset: (id: string) => void;
}) {
  const modified = defs.filter((d) => isModified(d.id));
  return (
    <div role="group" aria-label={t.sidebar.overhangSpeeds} className="flex flex-col gap-1.5 py-1.5">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <span className={cn("text-[13px]", modified.length > 0 ? "font-medium text-primary dark:text-ring" : "text-foreground/80")}>{t.sidebar.overhangSpeeds}</span>
        {modified.length > 0 && <ResetButton label={`${resetLabel}: ${t.sidebar.overhangSpeeds}`} hint={resetLabel} onReset={() => modified.forEach((d) => onReset(d.id))} />}
      </div>
      <div className="flex gap-1">
        {OVERHANG_ROW.map(({ id, from }) => {
          const def = defs.find((d) => d.id === id);
          if (def?.kind.type !== "number") return null;
          const value = values[id];
          return (
            <div key={id} className="flex min-w-0 flex-1 flex-col items-center gap-1">
              <span aria-hidden="true" className={cn("font-num text-[10.5px]", isModified(id) ? "text-primary dark:text-ring" : "text-muted-foreground")}>
                {from}
              </span>
              <NumberField
                compact
                hideLabel
                label={settingTexts[id]?.label ?? id}
                value={typeof value === "number" ? value : def.kind.min}
                min={def.kind.min}
                max={def.kind.max}
                step={def.kind.step}
                digits={1}
                className="w-full"
                onCommit={(v) => onChange(id, v)}
              />
            </div>
          );
        })}
      </div>
      <p className="text-[11px] leading-snug text-pretty text-muted-foreground">{t.sidebar.overhangSpeedsHint}</p>
    </div>
  );
}

/** The parts on the plate; the ones marked get the settings below. */
function PartPicker() {
  const { state, dispatch } = useSlicer();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-pretty text-muted-foreground">{t.sidebar.objectsHint}</p>
      <ul className="flex max-h-40 flex-col gap-0.5 overflow-y-auto rounded-2xl bg-foreground/[0.045] p-1">
        {state.objects.map((o) => {
          const active = state.selection.includes(o.id);
          const count = Object.keys(o.settings ?? {}).length;
          return (
            <li key={o.id}>
              <button
                type="button"
                aria-pressed={active}
                onClick={(e) => dispatch({ type: "select", id: o.id, additive: e.metaKey || e.ctrlKey || e.shiftKey })}
                className={cn(
                  "flex h-8 w-full items-center gap-2 rounded-xl px-2.5 text-left text-[13px] text-foreground/80 transition-colors duration-150 hover:bg-foreground/[0.05] focus-visible:outline-2 focus-visible:outline-ring",
                  active && "bg-foreground/[0.1] font-medium text-foreground hover:bg-foreground/[0.1]",
                )}
              >
                <Box aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{o.name}</span>
                {count > 0 && <span className="text-[11px] text-primary dark:text-ring">{t.profiles.changed(count)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Lowercase, without accents, so "aceleracao" finds "Aceleração". */
function fold(s: string): string {
  return foldText(s);
}

/** Settings whose name, explanation or setting id contain every word typed. */
export function searchSettings(defs: SettingDef[], query: string): SettingDef[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return defs.filter((d) => {
    const text = settingTexts[d.id];
    const hay = fold(`${text?.label ?? ""} ${text?.what ?? ""} ${d.id.replace(/_/g, " ")} ${settingGroupLabels[settingHome(d.id).group] ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
}

function DeletePreset({ name }: { name: string }) {
  const { actions, dispatch } = useSlicer();
  const remove = async () => {
    try {
      const { base } = await api.profile("process", name);
      if (!(await deleteProfile("process", name))) return;
      // Back to the one it was made from, not to the printer's usual one.
      if (base) dispatch({ type: "setProcess", process: base });
      await actions.profilesChanged();
      toast.success(t.profiles.deleted(name));
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    }
  };
  return (
    <Button variant="ghost" size="xs" onClick={() => void remove()}>
      <Trash2 />
      {t.profiles.deletePreset}
    </Button>
  );
}

/** Keeps the current settings as the user's own preset, to reuse in other projects. */
function SavePreset() {
  const { state, actions, dispatch } = useSlicer();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const saved = await saveProfile("process", state.process, name, state.overrides);
      if (!saved) return;
      await actions.profilesChanged(undefined, saved.name);
      dispatch({ type: "setProcess", process: saved.name });
      toast.success(t.profiles.presetSaved(saved.name));
      setOpen(false);
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) return;
        const processes = state.setup?.processes ?? [];
        const own = processes.some((p) => p.user && p.name === state.process);
        setName(own ? state.process : t.profiles.defaultName(state.process, processes.map((p) => p.name)));
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs">
          <BookmarkPlus />
          {t.profiles.savePreset}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 flex-col gap-2 p-3">
        <p className="text-xs leading-snug text-muted-foreground">{t.profiles.savePresetHint}</p>
        <Input
          autoFocus
          aria-label={t.profiles.saveAsHint}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) void save();
          }}
        />
        <Button size="sm" className="self-end" disabled={busy || !name.trim()} onClick={() => void save()}>
          {t.profiles.save}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
