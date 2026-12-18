import { motion } from "motion/react";
import { useState } from "react";
import { t } from "../../../../i18n/pt-BR";
import { groupLabels, strengthLabels } from "../../../../i18n/settings.pt-BR";
import { formatNumber } from "../../../../lib/format";
import { isHighQuality, matchChoice, qualityLevels, ADHESION_CHOICES, SUPPORT_CHOICES, type Choice } from "../../simple";
import { useSlicer } from "../../SlicerContext";
import { currentStrength, effectiveValues } from "../../state";
import type { SettingGroup, SettingValue } from "../../types";
import { SliceIcon } from "../icons";
import { Section } from "./Section";
import { SettingRow } from "./SettingRow";

export function ProcessSection() {
  const { state, dispatch } = useSlicer();
  if (!state.setup) return null;
  return (
    <Section
      title={t.sidebar.process}
      icon={<SliceIcon size={16} />}
      className="flex-1"
      aside={
        <div role="group" aria-label={t.sidebar.process} className="flex rounded-lg bg-surface-sunken p-0.5 text-[12px]">
          {(["simple", "advanced"] as const).map((level) => (
            <button
              key={level}
              type="button"
              aria-pressed={state.level === level}
              onClick={() => dispatch({ type: "setLevel", level })}
              className="relative rounded-md px-2.5 py-1 text-muted aria-pressed:text-fg"
            >
              {state.level === level && (
                <motion.span
                  layoutId="level-pill"
                  className="absolute inset-0 rounded-md bg-surface-raised shadow-sm"
                  transition={{ type: "spring", stiffness: 500, damping: 38 }}
                />
              )}
              <span className="relative">{t.sidebar[level]}</span>
            </button>
          ))}
        </div>
      }
    >
      {state.level === "simple" ? <SimpleProcess /> : <AdvancedProcess />}
    </Section>
  );
}

function SimpleProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const values = effectiveValues(state);
  const levels = qualityLevels(setup.processes);
  const current = levels.findIndex((l) => l.process.name === state.process);
  const strength = currentStrength(values, setup.strengths);
  const apply = (values: Record<string, SettingValue>) => dispatch({ type: "setOverrides", values });

  return (
    <div className="@container flex flex-col gap-5 overflow-auto pt-1">
      <div className="flex flex-col gap-2">
        <h3 className="section-title">{t.simple.quality}</h3>
        <div role="radiogroup" aria-label={t.simple.quality} className="grid grid-cols-3 gap-1 rounded-xl bg-surface-sunken p-1 @xs:grid-cols-6">
          {levels.map(({ level, process }, i) => (
            <button
              key={level}
              type="button"
              role="radio"
              aria-checked={i === current}
              title={process.name}
              onClick={() => dispatch({ type: "setProcess", process: process.name })}
              className="relative flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] text-muted aria-checked:text-fg"
            >
              {i === current && (
                <motion.span
                  layoutId="quality-pill"
                  className="absolute inset-0 rounded-lg bg-accent/25 ring-1 ring-accent/60"
                  transition={{ type: "spring", stiffness: 500, damping: 38 }}
                />
              )}
              <LayerGlyph lines={i + 2} />
              <span className="relative font-medium">{t.simple.qualityLevels[level]?.label}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-muted">
          {current >= 0
            ? `${t.simple.qualityLevels[levels[current]!.level]?.detail} ${formatNumber(levels[current]!.process.layerHeight, 2)} mm por camada.`
            : t.simple.qualityHint}
        </p>
      </div>

      {setup.strengths.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="section-title">{t.simple.strength}</h3>
          <div role="radiogroup" aria-label={t.simple.strength} className="grid grid-cols-2 gap-1.5">
            {setup.strengths.map((s, i) => (
              <OptionCard
                key={s.id}
                checked={strength === s.id}
                label={strengthLabels[s.id].label}
                detail={strengthLabels[s.id].detail}
                onClick={() => apply(s.values)}
                meter={(i + 1) / setup.strengths.length}
              />
            ))}
          </div>
          {strength === null && <p className="text-xs text-warn">{t.simple.custom}</p>}
        </div>
      )}

      <ChoiceGroup title={t.simple.support} choices={SUPPORT_CHOICES} texts={t.simple.supportOptions} values={values} onPick={apply} />
      <ChoiceGroup title={t.simple.adhesion} choices={ADHESION_CHOICES} texts={t.simple.adhesionOptions} values={values} onPick={apply} />
    </div>
  );
}

function ChoiceGroup({
  title,
  choices,
  texts,
  values,
  onPick,
}: {
  title: string;
  choices: Choice[];
  texts: Record<string, { label: string; detail: string }>;
  values: Record<string, SettingValue>;
  onPick: (values: Record<string, SettingValue>) => void;
}) {
  const picked = matchChoice(values, choices);
  return (
    <div className="flex flex-col gap-2">
      <h3 className="section-title">{title}</h3>
      <div role="radiogroup" aria-label={title} className="flex flex-col gap-1.5">
        {choices.map((c) => (
          <OptionCard
            key={c.id}
            checked={picked === c.id}
            label={texts[c.id]?.label ?? c.id}
            detail={texts[c.id]?.detail ?? ""}
            onClick={() => onPick(c.values)}
          />
        ))}
      </div>
      {picked === null && <p className="text-xs text-warn">{t.simple.custom}</p>}
    </div>
  );
}

function OptionCard({
  checked,
  label,
  detail,
  onClick,
  meter,
}: {
  checked: boolean;
  label: string;
  detail: string;
  onClick: () => void;
  meter?: number;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onClick}
      className="group flex flex-col gap-0.5 rounded-xl border border-border bg-surface-raised/60 px-3 py-2 text-left transition-[border-color,background-color,transform] duration-150 hover:border-faint/70 active:scale-[0.98] aria-checked:border-accent aria-checked:bg-accent/12"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium">{label}</span>
        <span
          aria-hidden="true"
          className="size-3.5 rounded-full border-2 border-faint transition-colors group-aria-checked:border-accent group-aria-checked:bg-accent group-aria-checked:shadow-[0_0_0_3px_var(--color-surface)_inset]"
        />
      </span>
      {meter !== undefined && (
        <span aria-hidden="true" className="my-1 h-1 overflow-hidden rounded-full bg-white/8">
          <span className="block h-full rounded-full bg-mint" style={{ width: `${meter * 100}%` }} />
        </span>
      )}
      <span className="text-[11px] leading-snug text-muted">{detail}</span>
    </button>
  );
}

function LayerGlyph({ lines }: { lines: number }) {
  const gap = 14 / lines;
  return (
    <svg width="18" height="16" viewBox="0 0 18 16" aria-hidden="true" className="relative">
      {Array.from({ length: lines }, (_, i) => (
        <rect key={i} x="1" y={1 + i * gap} width="16" height={Math.max(0.8, gap - 1)} rx="0.6" fill="currentColor" opacity={0.5 + i / (2 * lines)} />
      ))}
    </svg>
  );
}

const GROUPS = Object.keys(groupLabels) as SettingGroup[];

function AdvancedProcess() {
  const { state, dispatch } = useSlicer();
  const setup = state.setup!;
  const groups = GROUPS.filter((g) => (g !== "multiColor" || setup.machine.multiMaterial) && setup.settings.some((s) => s.group === g));
  const [tab, setTab] = useState<SettingGroup>(groups[0] ?? "quality");
  const values = effectiveValues(state);
  const preset = setup.processes.find((p) => p.name === state.process);
  const processes = [...setup.processes].sort((a, b) => b.layerHeight - a.layerHeight);
  const changed = Object.keys(state.overrides).filter((id) => preset?.values[id] !== state.overrides[id]).length;

  return (
    <div className="flex min-h-0 flex-col gap-3 pt-1">
      <label className="flex flex-col gap-1">
        <span className="section-title">{t.sidebar.preset}</span>
        <select
          className="field"
          value={state.process}
          onChange={(e) => dispatch({ type: "setProcess", process: e.target.value })}
        >
          {processes.map((p) => (
            <option key={p.name} value={p.name}>
              {formatNumber(p.layerHeight, 2)} mm · {isHighQuality(p) ? "Alta qualidade" : "Padrão"}
            </option>
          ))}
        </select>
        {changed > 0 && (
          <span className="text-[11px] text-accent">
            {changed} {changed === 1 ? "ajuste alterado" : "ajustes alterados"}
          </span>
        )}
      </label>

      <div role="tablist" aria-label={t.sidebar.process} className="-mx-1 flex gap-0.5 overflow-x-auto border-b border-border px-1">
        {groups.map((g) => (
          <button
            key={g}
            type="button"
            role="tab"
            aria-selected={tab === g}
            onClick={() => setTab(g)}
            className="relative shrink-0 px-2 pt-1 pb-2 text-[12px] whitespace-nowrap text-muted aria-selected:text-fg"
          >
            {groupLabels[g]}
            {tab === g && (
              <motion.span layoutId="process-tab" className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-accent" />
            )}
          </button>
        ))}
      </div>

      <div role="tabpanel" aria-label={groupLabels[tab]} className="flex min-h-0 flex-col gap-4 overflow-auto pr-1">
        {setup.settings
          .filter((s) => s.group === tab)
          .map((def) => (
            <SettingRow
              key={def.id}
              def={def}
              value={values[def.id]}
              modified={def.id in state.overrides && preset?.values[def.id] !== state.overrides[def.id]}
              onChange={(value) => dispatch({ type: "setOverride", id: def.id, value })}
              onReset={() => dispatch({ type: "clearOverride", id: def.id })}
            />
          ))}
      </div>
    </div>
  );
}
