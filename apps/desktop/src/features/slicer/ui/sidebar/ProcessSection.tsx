import { ChevronRight, GitCompareArrows, Search } from "@/components/icons";
import { LayoutGroup, motion } from "motion/react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { ADHESION_CHOICES, isRecommended, matchChoice, presetKind, qualityLevels, SUPPORT_CHOICES, type Choice, type QualityLevel } from "../../simple";
import { AskBrix } from "../guide/AskBrix";
import { openGuide } from "../../guide/ask";
import { useSlicer } from "../../SlicerContext";
import { changedOverrides, currentStrength, effectiveValues } from "../../state";
import { overAir, plateNeed, useSupportNeed } from "../../supportNeed";
import type { SettingDef, SettingValue } from "../../types";
import { CompareProfiles } from "../CompareProfiles";
import { NumberField } from "../NumberField";
import { OBJECT_SETTINGS } from "../ObjectExtras";
import { deleteProfile, saveProfile } from "../profiles";
import { AdhesionArt, Caption, drawn, LayerSteps, PieceFigure, plasticStyle, StrengthArt, SupportArt } from "./PieceFigure";
import { PlateSetup } from "./PlateSetup";
import { ResetButton, SettingRow } from "./SettingRow";

export function ProcessSection() {
  const { state, dispatch } = useSlicer();
  if (!state.setup) return null;
  const advanced = state.level === "advanced";
  const values = effectiveValues(state);
  return (
    <section data-lesson="process" aria-label={t.sidebar.process} className="px-4 pb-5">
      {/* Stays in reach while the settings scroll under it. */}
      <div className="sticky top-0 z-20 -mx-4 flex h-12 items-center justify-between gap-3 bg-popover px-4">
        <span className="line-clamp-2 min-w-0 text-xs leading-tight text-balance text-muted-foreground tabular-nums">
          {`${t.simple.walls}: ${String(values.wall_loops ?? 2)} · ${t.simple.infill}: ${String(values.sparse_infill_density ?? 15)}%`}
        </span>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {t.sidebar.advancedSwitch}
          <Switch checked={advanced} onCheckedChange={(on) => dispatch({ type: "setLevel", level: on ? "advanced" : "simple" })} />
        </label>
      </div>
      <PlateSetup />
      <motion.div key={advanced ? "advanced" : "simple"} {...tabPanelTransition}>
        {advanced ? <AdvancedProcess /> : <SimpleProcess />}
      </motion.div>
    </section>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="px-0.5 text-[13px] font-semibold tracking-[-0.01em] text-foreground">{children}</h3>;
}

interface FigureChoice {
  id: string;
  label: string;
  detail: string;
  figure: React.ReactNode;
}

/** Choices side by side, each one a drawing of what it does. One line under them explains the one picked, or the one under the pointer. */
function FigureChoices({
  title,
  choices,
  value,
  onPick,
  onLook,
  none,
}: {
  title: string;
  choices: FigureChoice[];
  value: string | null;
  onPick: (id: string) => void;
  /** The one under the pointer, or null. */
  onLook?: (id: string | null) => void;
  /** Said when no choice is the one in use. */
  none: React.ReactNode;
}) {
  const [looking, setLooking] = useState<string | null>(null);
  const look = (id: string | null) => {
    setLooking(id);
    onLook?.(id);
  };
  const shown = choices.find((c) => c.id === (looking ?? value));
  const group = useId();
  return (
    <div className="flex flex-col gap-2">
      <Heading>{title}</Heading>
      <LayoutGroup id={group}>
        <RadioGroup
          aria-label={title}
          value={value ?? ""}
          onValueChange={onPick}
          onPointerLeave={() => look(null)}
          className="gap-0 rounded-[20px] bg-foreground/[0.045] p-1"
          style={{ gridTemplateColumns: `repeat(${choices.length}, minmax(min-content, 1fr))` }}
        >
          {choices.map((c) => (
            <RadioCard
              key={c.id}
              value={c.id}
              aria-describedby={`${group}-${c.id}`}
              onPointerEnter={(e) => e.pointerType === "mouse" && look(c.id)}
              className="items-center gap-1.5 rounded-2xl bg-transparent px-1 pt-2.5 pb-2 hover:bg-foreground/[0.05] data-[state=checked]:bg-transparent"
            >
              {value === c.id && <ActivePill layoutId="picked" variant="segment" className="rounded-2xl" />}
              <span className="relative z-10 flex w-full justify-center px-1 opacity-60 transition-opacity duration-150 group-hover/radio:opacity-100 group-data-[state=checked]/radio:opacity-100">
                {c.figure}
              </span>
              <span className="relative z-10 text-center text-xs leading-tight font-medium text-balance text-muted-foreground transition-colors duration-150 group-data-[state=checked]/radio:text-foreground">
                {c.label}
              </span>
              <span id={`${group}-${c.id}`} className="sr-only">
                {c.detail}
              </span>
            </RadioCard>
          ))}
        </RadioGroup>
      </LayoutGroup>
      {/* Two lines kept, so nothing below moves while the pointer goes over the choices. */}
      <div className="min-h-8 px-0.5 text-xs leading-4 text-pretty text-muted-foreground">{shown ? shown.detail : none}</div>
    </div>
  );
}

/** What automatic supports will do with the plate of now, or null while there is nothing to say. */
function useDecidedSupport(on: boolean): string | null {
  const { state } = useSlicer();
  const parts = useMemo(() => state.objects.filter((o) => o.printable !== false && !o.calibration && o.settings?.enable_support !== false), [state.objects]);
  const over = overAir(state);
  useSupportNeed(parts, over, on);
  if (!on || parts.length === 0) return null;
  const need = plateNeed(parts, over);
  if (need === null) return null;
  const say = t.simple.supportDecided;
  if (!need) return say.looking;
  return need.places === 0 ? say.none : say.some(need.places, need.floating);
}

function SimpleProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const brixHelps = useHelpSwitches().all;
  const values = effectiveValues(state);
  const levels = qualityLevels(setup.processes, setup.machine.nozzleDiameter, setup.defaultProcess);
  const extreme = levels.find((l) => l.level === "extreme");
  const scale = levels.filter((l) => l !== extreme);
  const current = levels.find((l) => l.process.name === state.process);
  const strength = currentStrength(values, setup.strengths);
  const strengthIds = Object.keys(setup.strengths[0]?.values ?? {});
  const extremeAsIs = current?.level === "extreme" && !strengthIds.some((id) => id in state.overrides);
  const apply = (values: Record<string, SettingValue>) => dispatch({ type: "setOverrides", values });
  // Makers' presets seldom match one of our choices: that is not a change the person made.
  const changed = changedOverrides(state);
  const ownPreset = setup.processes.find((p) => p.name === state.process)?.user ?? false;
  const touched = (ids: string[]) => ownPreset || ids.some((id) => id in changed);
  const note = (choices: Choice[]) => <CustomNote touched={touched(choices.flatMap((c) => Object.keys(c.values)))} />;

  // Under the pointer: the drawing tries the choice on before it is picked.
  const [lookLevel, setLookLevel] = useState<QualityLevel | null>(null);
  const [lookStrength, setLookStrength] = useState<string | null>(null);
  const level = levels.find((l) => l.level === lookLevel) ?? current;
  const trying = lookLevel !== null && level !== current;
  // Choosing a finish keeps what was set by hand, and so does the drawing.
  const look: Record<string, SettingValue> = {
    ...values,
    ...(trying ? { ...level!.process.values, ...state.overrides, layer_height: level!.process.layerHeight } : {}),
    ...setup.strengths.find((s) => s.id === lookStrength)?.values,
  };
  const layer = drawn(look.layer_height, 0.2);

  const support = matchChoice(values, SUPPORT_CHOICES);
  const decided = useDecidedSupport(support === "auto");

  const pick = <T extends string>(choices: Choice[], id: T) => {
    const c = choices.find((x) => x.id === id);
    if (c) apply(c.values);
  };

  return (
    <div className="plastic flex flex-col gap-3.5 pt-1" style={plasticStyle(state.slots[0]?.color)}>
      {brixHelps && (
        <AskBrix
          disabled={state.objects.length === 0 || state.slice.status === "slicing"}
          onClick={() => {
            dispatch({ type: "setView", view: "prepare" });
            openGuide();
          }}
        />
      )}

      <div className="flex flex-col gap-2">
        <Heading>{t.simple.quality}</Heading>
        <LayoutGroup id="quality-segment">
          <RadioGroup
            aria-label={t.simple.quality}
            value={current?.process.name ?? ""}
            onValueChange={(process) => dispatch({ type: "setProcess", process, level: true })}
            onPointerLeave={() => setLookLevel(null)}
            className="gap-0 rounded-[20px] bg-foreground/[0.045] p-1"
          >
            <div className="relative px-3 pt-6">
              <Caption className="left-3">{t.simple.outside}</Caption>
              <Caption className="right-3">{t.simple.inside}</Caption>
              <div key={state.process} className="piece-print">
                <PieceFigure layer={layer} walls={drawn(look.wall_loops, 2)} infill={drawn(look.sparse_infill_density, 15)} />
              </div>
            </div>
            <div className="flex flex-col px-3 pt-2 pb-1">
              <p className="flex items-baseline justify-between gap-2">
                <span className="text-[15px] font-semibold tracking-[-0.015em]">{level ? t.simple.qualityLevels[level.level]?.label : t.profiles.mine}</span>
                <span className="font-num text-xs text-muted-foreground">{formatNumber(layer, 2)} mm</span>
              </p>
              {/* Two lines at most: a longer text would push the choices from under the pointer. */}
              <p className="min-h-8 text-xs leading-4 text-pretty text-muted-foreground">
                {!level ? t.simple.qualityHint : level === extreme ? t.simple.extremeShort : t.simple.qualityLevels[level.level]?.detail}
              </p>
            </div>
            <div className="grid" style={{ gridTemplateColumns: `repeat(${Math.max(1, scale.length)}, minmax(0, 1fr))` }}>
              {scale.map(({ level: id, process }) => (
                <RadioCard
                  key={id}
                  value={process.name}
                  aria-label={`${t.simple.qualityLevels[id]?.label}, ${formatNumber(process.layerHeight, 2)} mm`}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setLookLevel(id)}
                  className="items-center rounded-2xl bg-transparent px-1.5 py-2.5 hover:bg-foreground/[0.05] data-[state=checked]:bg-transparent"
                >
                  {current?.level === id && <ActivePill layoutId="quality-active-pill" variant="segment" className="rounded-2xl" />}
                  <span className="relative z-10 flex w-full justify-center opacity-55 transition-opacity duration-150 group-hover/radio:opacity-100 group-data-[state=checked]/radio:opacity-100">
                    <LayerSteps layer={process.layerHeight * (0.4 / (setup.machine.nozzleDiameter || 0.4))} />
                  </span>
                </RadioCard>
              ))}
            </div>
            {scale.length > 1 && (
              <div aria-hidden="true" className="flex justify-between gap-2 px-3 pt-0.5 pb-2 text-2xs text-muted-foreground">
                <span>{t.simple.faster}</span>
                <span>{t.simple.finer}</span>
              </div>
            )}
            {extreme && (
              <RadioCard
                value={extreme.process.name}
                onPointerEnter={(e) => e.pointerType === "mouse" && setLookLevel("extreme")}
                className="flex-row items-center gap-3 rounded-2xl bg-transparent px-3 py-2.5 hover:bg-foreground/[0.05] data-[state=checked]:bg-transparent"
              >
                {current === extreme && <ActivePill layoutId="quality-active-pill" variant="segment" className="rounded-2xl" />}
                <span className="relative z-10 min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">{t.simple.qualityLevels.extreme?.label}</span>
                  <span className="block text-xs leading-4 text-pretty text-muted-foreground">
                    {current === extreme ? t.simple.qualityLevels.extreme?.detail : t.simple.extremeShort}
                  </span>
                </span>
                <span className="relative z-10 flex">
                  <RadioDot />
                </span>
              </RadioCard>
            )}
          </RadioGroup>
        </LayoutGroup>
      </div>

      {setup.strengths.length > 0 && (
        <FigureChoices
          title={t.simple.strength}
          value={strength}
          onPick={(id) => pick(setup.strengths, id)}
          onLook={setLookStrength}
          choices={setup.strengths.map((s) => ({
            id: s.id,
            ...strengthLabels[s.id],
            figure: <StrengthArt walls={drawn(s.values.wall_loops, 2)} infill={drawn(s.values.sparse_infill_density, 15)} />,
          }))}
          none={extremeAsIs ? t.simple.extremeStrength : note(setup.strengths)}
        />
      )}
      <FigureChoices
        title={t.simple.support}
        value={support}
        onPick={(id) => pick(SUPPORT_CHOICES, id)}
        choices={SUPPORT_CHOICES.map(({ id }) => ({ id, ...t.simple.supportOptions[id]!, ...(id === "auto" && decided && { detail: decided }), figure: <SupportArt id={id} /> }))}
        none={note(SUPPORT_CHOICES)}
      />
      <FigureChoices
        title={t.simple.adhesion}
        value={matchChoice(values, ADHESION_CHOICES)}
        onPick={(id) => pick(ADHESION_CHOICES, id)}
        choices={ADHESION_CHOICES.map(({ id }) => ({ id, ...t.simple.adhesionOptions[id]!, figure: <AdhesionArt id={id} /> }))}
        none={note(ADHESION_CHOICES)}
      />
    </div>
  );
}

/** Why no choice is marked: the person changed it, or the printer's maker has a value of its own. */
function CustomNote({ touched }: { touched: boolean }) {
  const { dispatch } = useSlicer();
  if (!touched) return <p>{t.simple.makers}</p>;
  return (
    <p>
      <span>{t.simple.custom}</span>{" "}
      <Button variant="link" size="xs" className="inline h-auto px-0 py-0 align-baseline" onClick={() => dispatch({ type: "setLevel", level: "advanced" })}>
        {t.simple.seeAdvanced}
      </Button>
    </p>
  );
}

/** Names in a row, as in Bambu Studio: all five stay readable, with no icon to learn. */
function PageTabs({ pages }: { pages: { id: SettingPage; dirty: boolean }[] }) {
  return (
    <TabsList variant="line" aria-label={t.sidebar.process} className="-mx-2 flex h-9 justify-between gap-0 border-0 @[290px]:-mx-1">
      {pages.map(({ id, dirty }) => (
        <TabsTrigger key={id} value={id} aria-label={settingPageLabels[id]} className="rounded-md text-[11.5px] tracking-[-0.01em] @[290px]:text-xs">
          {settingPageShort[id]}
          {dirty && <span aria-hidden="true" className="absolute -top-0.5 -right-1.5 size-1.5 rounded-full bg-primary dark:bg-ring" />}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}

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
          <div className="@container sticky top-12 z-[9] -mx-1 bg-popover px-1 pb-1">
            <PageTabs pages={pages.map(({ page: id, groups }) => ({ id, dirty: groups.some((g) => g.defs.some((d) => isModified(d.id))) }))} />
          </div>
          {pages.map(({ page: id, groups }) => (
            <TabsContent key={id} value={id} className="flex flex-col gap-2 pt-2 outline-none">
              {groups.map((g) => {
                const lines = g.defs.filter((d) => settingUse(d.id, values).state !== "hidden");
                if (lines.length === 0) return null;
                const overhangs = lines.filter((d) => OVERHANG_IDS.has(d.id));
                return (
                  <Collapsible key={g.id} defaultOpen className="rounded-2xl bg-foreground/[0.045] px-3">
                    <CollapsibleTrigger className="group flex h-11 w-full items-center gap-2 rounded-lg text-left">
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
