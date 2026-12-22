import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n/pt-BR";
import { settingTexts } from "@/i18n/settings.pt-BR";
import type { SettingValue } from "../../slicer/types";
import type { ParsedRecommendations } from "../types";

function formatSettingVal(v: SettingValue, id: string): string {
  if (typeof v === "boolean") return v ? t.sidebar.on : t.sidebar.off;
  if (typeof v === "number") {
    if (id.includes("density")) return `${v}%`;
    if (id.includes("height") || id.includes("width")) return `${v} mm`;
    return String(v);
  }
  const opt = settingTexts[id]?.options?.[v];
  return opt ?? v;
}

interface SuggestedSettingsCardProps {
  recommendations: ParsedRecommendations;
  currentValues: Record<string, SettingValue>;
  onApply: (values: Record<string, SettingValue>) => void;
}

export function SuggestedSettingsCard({ recommendations, currentValues, onApply }: SuggestedSettingsCardProps) {
  if (recommendations.settings.length === 0 && !recommendations.suggestedMaterial) return null;

  // A description can mention a setting twice; the last mention wins, as it does when applied.
  const settings = [...new Map(recommendations.settings.map((s) => [s.settingId, s])).values()];

  const patch: Record<string, SettingValue> = {};
  for (const s of settings) {
    patch[s.settingId] = s.value;
  }

  return (
    <section className="border-t border-border pt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-base font-semibold">{t.hub.detail.settingsTitle}</h4>
        {recommendations.settings.length > 0 && (
          <Button size="sm" onClick={() => onApply(patch)}>
            <Check className="size-3.5" />
            <span className="truncate">{t.hub.detail.applySettings}</span>
          </Button>
        )}
      </div>

      {recommendations.suggestedMaterial && (
        <p className="mt-2 text-sm text-muted-foreground">
          {t.object.filament}: <span className="font-medium text-foreground">{recommendations.suggestedMaterial}</span>
        </p>
      )}

      {recommendations.settings.length > 0 && (
        <div className="mt-2 divide-y divide-border">
          {settings.map((s) => {
            const label = settingTexts[s.settingId]?.label ?? s.settingId;
            const current = currentValues[s.settingId];
            return (
              <div key={s.settingId} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 py-2 text-sm">
                <span className="truncate font-medium">{label}</span>
                <span className="text-muted-foreground tabular-nums">{current !== undefined ? formatSettingVal(current, s.settingId) : "—"}</span>
                <span className="font-semibold text-primary tabular-nums">→ {formatSettingVal(s.value, s.settingId)}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
