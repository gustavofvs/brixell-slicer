import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import type { SettingValue } from "../../slicer/types";
import { NumberField } from "../../slicer/ui/NumberField";
import { fieldValue } from "../runtime/clean";
import { pluginHost } from "../runtime/host";
import type { AskField, Installed, PluginSetting } from "../types";
import { attempt } from "./attempt";

/** One line of a form a plugin asked for: name and help on the left, the control on the right or under it. */
export function PluginField({
  field,
  value,
  onChange,
  live = false,
}: {
  field: AskField;
  value: SettingValue;
  onChange: (v: SettingValue) => void;
  live?: boolean;
}) {
  const id = useId();
  const wide = field.type === "text";
  const describe = field.help ? `${id}-help` : undefined;
  return (
    <div className={wide ? "flex flex-col gap-1.5" : "flex min-h-9 items-center justify-between gap-4"}>
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm">
          {field.label}
        </label>
        {field.help && (
          <p id={describe} className="text-xs text-pretty text-muted-foreground">
            {field.help}
          </p>
        )}
      </div>
      {field.type === "toggle" ? (
        <Switch id={id} aria-describedby={describe} checked={value === true} onCheckedChange={onChange} />
      ) : field.type === "choice" ? (
        <Select value={String(value)} onValueChange={onChange}>
          <SelectTrigger id={id} aria-describedby={describe} className="w-44 shrink-0">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : field.type === "number" ? (
        <NumberField
          label={field.label}
          hideLabel
          value={typeof value === "number" ? value : 0}
          onCommit={onChange}
          min={field.min}
          max={field.max}
          step={field.step}
          unit={field.unit}
          digits={3}
          className="w-28 shrink-0"
        />
      ) : (
        <TextInput key={live ? undefined : String(value)} id={id} describe={describe} value={String(value ?? "")} onChange={onChange} live={live} />
      )}
    </div>
  );
}

/** Saves when leaving the box, so half an address is never used. `live` tells every letter. */
function TextInput({ id, describe, value, onChange, live }: { id: string; describe?: string; value: string; onChange: (v: string) => void; live: boolean }) {
  const [draft, setDraft] = useState(value);
  const commit = () => draft !== value && onChange(draft.trim());
  return (
    <Input
      id={id}
      aria-describedby={describe}
      value={live ? value : draft}
      spellCheck={false}
      autoComplete="off"
      onChange={(e) => (live ? onChange(e.target.value) : setDraft(e.target.value))}
      onBlur={live ? undefined : commit}
      onKeyDown={(e) => !live && e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

/** A plugin's own settings: all of them, or the ones of one print mode. */
export function PluginSettings({ plugin, mode, secrets, onSecret }: { plugin: Installed; mode?: string; secrets?: string[]; onSecret?: () => void }) {
  const { id, settings } = plugin.manifest;
  const shown = settings.filter((s) => s.mode === mode && (s.type !== "secret" || secrets));
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {shown.map((s) =>
        s.type === "secret" ? (
          <SecretField key={s.key} plugin={id} setting={s} saved={secrets!.includes(s.key)} onSaved={onSecret} />
        ) : (
          <PluginField
            key={s.key}
            field={{ ...s, type: s.type === "host" ? "text" : s.type }}
            value={plugin.settings[s.key] ?? fieldValue({ ...s, type: s.type === "host" ? "text" : s.type }, s.default)}
            onChange={(v) => void attempt(() => pluginHost.setSettings(id, { ...plugin.settings, [s.key]: v }))}
          />
        ),
      )}
    </div>
  );
}

/** A password: written once, kept in the system's keychain and never shown again. */
function SecretField({ plugin, setting, saved, onSaved }: { plugin: string; setting: PluginSetting; saved: boolean; onSaved?: () => void }) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const store = async (value: string) => {
    setBusy(true);
    if (await attempt(() => pluginHost.setSecret(plugin, setting.key, value))) {
      setDraft("");
      onSaved?.();
    }
    setBusy(false);
  };
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft) void store(draft);
      }}
    >
      <label htmlFor={id} className="text-sm">
        {setting.label}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="off"
          aria-describedby={`${id}-help`}
          value={draft}
          placeholder={saved ? t.plugins.secretSaved : t.plugins.secretEmpty}
          onChange={(e) => setDraft(e.target.value)}
        />
        <Button type="submit" variant="outline" disabled={busy || !draft}>
          {t.plugins.secretSave}
        </Button>
        {saved && (
          <Button variant="ghost" disabled={busy} onClick={() => void store("")}>
            {t.plugins.secretForget}
          </Button>
        )}
      </div>
      <p id={`${id}-help`} className="text-xs text-pretty text-muted-foreground">
        {setting.help ? `${setting.help} ` : ""}
        {t.plugins.secretHint}
      </p>
    </form>
  );
}
