import { open } from "@tauri-apps/plugin-dialog";
import { Disc3, FileDown, GitCompareArrows, Printer, Trash2, UserRound } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input, inputClass } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import { api, asAppError } from "../api";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import type { ProfileDetail, ProfileField } from "../types";
import { CompareProfiles } from "./CompareProfiles";
import { NumberField } from "./NumberField";

export type EditableKind = "machine" | "filament";
export interface ProfileTarget {
  kind: EditableKind;
  name: string;
  /** The ACE slot the filament editor was opened from: a copy saved here goes in that slot only. */
  slot?: number;
}

type Value = number | string;

/**
 * Printer and filament profiles: pick one on the left, change values on the
 * right and save it under your own name. Vendor profiles are never changed;
 * saving one of yours under its own name updates it.
 */
export function ProfileEditor({ target, onTargetChange }: { target: ProfileTarget | null; onTargetChange: (t: ProfileTarget | null) => void }) {
  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onTargetChange(null)}>
      <DialogContent closeLabel={t.appSettings.close} className="h-[min(680px,calc(100dvh-3rem))] max-w-4xl p-0">
        {target && <Editor target={target} onTargetChange={onTargetChange} />}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ target, onTargetChange }: { target: ProfileTarget; onTargetChange: (t: ProfileTarget) => void }) {
  const { state, printers, actions, dispatch } = useSlicer();
  const [detail, setDetail] = useState<ProfileDetail | null>(null);
  const [draft, setDraft] = useState<Record<string, Value>>({});
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const [comparing, setComparing] = useState(false);
  const list = useMemo(() => {
    const all = target.kind === "machine" ? printers : (state.setup?.filaments ?? []);
    return { mine: all.filter((p) => p.user), vendor: all.filter((p) => !p.user) };
  }, [target.kind, printers, state.setup]);

  useEffect(() => {
    let live = true;
    api
      .profile(target.kind, target.name)
      .then((d) => {
        if (!live) return;
        setDetail(d);
        setDraft({});
        setName(d.user ? d.name : t.profiles.defaultName(d.name));
      })
      .catch((err) => toast.error(errorMessage(asAppError(err))));
    return () => {
      live = false;
    };
  }, [target.kind, target.name]);

  const changed = detail ? Object.keys(draft).filter((id) => draft[id] !== detail.values[id]) : [];
  const updatesOwn = detail?.user === true && name.trim() === detail.name;

  const save = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      const changes = Object.fromEntries(changed.map((id) => [id, draft[id]]));
      const saved = await api.saveUserProfile(detail.kind, detail.name, name, changes);
      const usedPrinter = target.kind === "machine" && state.setup?.machine.name === detail.name;
      await actions.profilesChanged(usedPrinter ? saved.name : undefined);
      // The slot it was opened from now uses the copy; the other slots keep theirs.
      if (target.kind === "filament" && target.slot !== undefined && saved.name !== detail.name) {
        dispatch({ type: "setSlot", slot: target.slot, patch: { filament: saved.name } });
      }
      toast.success(t.profiles.saved(saved.name));
      if (saved.name === detail.name) {
        setDetail(saved);
        setDraft({});
      } else {
        onTargetChange({ ...target, name: saved.name });
      }
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!detail?.user) return;
    const choice = await confirm({
      tone: "danger",
      title: t.warnings.deleteProfileTitle(detail.name),
      description: t.warnings.deleteProfileDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "delete", label: t.warnings.deleteProfileConfirm, variant: "destructive" },
      ],
    });
    if (choice !== "delete") return;
    setBusy(true);
    try {
      await api.deleteUserProfile(detail.kind, detail.name);
      await actions.profilesChanged();
      toast.success(t.profiles.deleted(detail.name));
      const next = detail.base ?? list.vendor[0]?.name;
      if (next) onTargetChange({ kind: target.kind, name: next });
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  const importFile = async () => {
    const machine = state.setup?.machine.name;
    if (!machine) return;
    const path = await open({
      multiple: false,
      filters: [{ name: t.profiles.importFilter, extensions: ["json", "zip", "orca_printer", "orca_filament", "bbscfg", "bbsflmt"] }],
    });
    if (typeof path !== "string") return;
    setBusy(true);
    try {
      const done = await api.importProfiles(path, machine);
      await actions.profilesChanged();
      toast.success(t.profiles.imported(done.length), { description: t.profiles.importedDetail(done.map((p) => p.name).join(", ")) });
      const first = done.find((p) => p.kind === target.kind) ?? done.find((p) => p.kind !== "process");
      if (first && first.kind !== "process") onTargetChange({ kind: first.kind, name: first.name });
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  const multiMaterial = state.setup?.machine.multiMaterial ?? false;
  const groups: { group: string; fields: ProfileField[] }[] = [];
  for (const f of detail?.fields ?? []) {
    // The ACE swap G-code only matters with several filaments.
    if (f.id === "change_filament_gcode" && !multiMaterial) continue;
    const g = groups.find((x) => x.group === f.group);
    if (g) g.fields.push(f);
    else groups.push({ group: f.group, fields: [f] });
  }

  return (
    <div className="grid h-full min-h-0 grid-cols-[240px_minmax(0,1fr)]">
      <nav className="flex min-h-0 flex-col gap-3 border-r border-border bg-sidebar/60 p-3 pt-4">
        <DialogTitle className="px-2 text-base">{t.profiles.title}</DialogTitle>
        <div role="tablist" aria-label={t.profiles.title} className="grid grid-cols-2 gap-1 rounded-xl bg-foreground/5 p-1">
          {(["machine", "filament"] as const).map((kind) => {
            const Icon = kind === "machine" ? Printer : Disc3;
            const active = target.kind === kind;
            return (
              <button
                key={kind}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  if (active) return;
                  const name = kind === "machine" ? state.setup?.machine.name : state.slots[0]?.filament;
                  if (name) onTargetChange(kind === "filament" ? { kind, name, slot: 0 } : { kind, name });
                }}
                className={cn(
                  "flex h-7 items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                  active && "bg-card text-foreground shadow-card",
                )}
              >
                <Icon className="size-3.5" />
                {t.profiles.kinds[kind]}
              </button>
            );
          })}
        </div>
        <ScrollArea className="min-h-0 flex-1">
          <ProfileList title={t.profiles.mine} items={list.mine} empty={t.profiles.noMine} target={target} onPick={onTargetChange} />
          <ProfileList title={t.profiles.vendor} items={list.vendor} target={target} onPick={onTargetChange} />
        </ScrollArea>
        <Button variant="ghost" size="sm" className="justify-start" onClick={() => setComparing(true)}>
          <GitCompareArrows />
          {t.profiles.compare}
        </Button>
        <Button variant="ghost" size="sm" className="justify-start" disabled={busy} onClick={() => void importFile()}>
          <FileDown />
          {t.profiles.import}
        </Button>
        <CompareProfiles
          open={comparing}
          kind={target.kind}
          first={target.name}
          names={[...list.mine, ...list.vendor].map((p) => p.name)}
          onClose={() => setComparing(false)}
        />
      </nav>

      <div className="flex min-h-0 flex-col">
        <header className="border-b border-border px-7 pt-5 pb-4 pr-14">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-lg font-semibold">{detail?.name ?? target.name}</h3>
            {detail && (
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                  detail.user ? "bg-primary/12 text-primary" : "bg-foreground/6 text-muted-foreground",
                )}
              >
                {detail.user ? t.profiles.mineBadge : t.profiles.vendorBadge}
              </span>
            )}
          </div>
          <DialogDescription className="mt-0.5">{detail?.base ? t.profiles.madeFrom(detail.base) : t.profiles.description}</DialogDescription>
        </header>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-5 px-7 py-5">
            {groups.map(({ group, fields }) => (
              <section key={group} aria-label={t.profiles.groups[group] ?? group}>
                <h4 className="mb-2 text-xs font-medium text-muted-foreground">{t.profiles.groups[group] ?? group}</h4>
                <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card shadow-card">
                  {fields.map((f) => (
                    <FieldRow
                      key={f.id}
                      field={f}
                      value={draft[f.id] ?? detail?.values[f.id]}
                      changed={f.id in draft && draft[f.id] !== detail?.values[f.id]}
                      onChange={(v) => setDraft((d) => ({ ...d, [f.id]: v }))}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </ScrollArea>

        <footer className="flex items-center gap-2 border-t border-border px-7 py-3">
          {detail?.user && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => void remove()}>
              <Trash2 />
              {t.profiles.delete}
            </Button>
          )}
          <span className="ml-auto text-xs text-muted-foreground tabular-nums">{changed.length > 0 && t.profiles.changed(changed.length)}</span>
          {changed.length > 0 && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDraft({})}>
              {t.profiles.reset}
            </Button>
          )}
          <Input
            aria-label={t.profiles.saveAsHint}
            placeholder={t.profiles.saveAsHint}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && name.trim()) void save();
            }}
            className="w-56"
          />
          <Button size="sm" disabled={busy || !detail || !name.trim() || (updatesOwn && changed.length === 0)} onClick={() => void save()}>
            {updatesOwn ? t.profiles.save : t.profiles.saveAs}
          </Button>
        </footer>
      </div>
    </div>
  );
}

function ProfileList({
  title,
  items,
  empty,
  target,
  onPick,
}: {
  title: string;
  items: { name: string }[];
  empty?: string;
  target: ProfileTarget;
  onPick: (t: ProfileTarget) => void;
}) {
  if (items.length === 0 && !empty) return null;
  return (
    <div className="mb-3 flex flex-col gap-0.5">
      <span className="px-2 pb-1 text-xs text-muted-foreground">{title}</span>
      {items.length === 0 && <p className="px-2 text-xs leading-snug text-muted-foreground/80">{empty}</p>}
      {items.map((p) => {
        const active = p.name === target.name;
        return (
          <button
            key={p.name}
            type="button"
            aria-current={active || undefined}
            onClick={() => onPick({ ...target, name: p.name })}
            className={cn(
              "flex min-h-8 items-center gap-2 rounded-lg px-2 py-1 text-left text-sm text-muted-foreground outline-none transition-colors duration-100 hover:bg-accent/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
              active && "bg-accent text-foreground",
            )}
          >
            {title === t.profiles.mine && <UserRound className="size-3.5 shrink-0 text-primary" />}
            <span className="min-w-0 truncate">{p.name.replace(/ @.*$/, "")}</span>
          </button>
        );
      })}
    </div>
  );
}

function FieldRow({ field, value, changed, onChange }: { field: ProfileField; value: Value | undefined; changed: boolean; onChange: (v: Value) => void }) {
  const text = t.profiles.fields[field.id] ?? { label: field.id, help: "" };
  const k = field.kind;
  const multiline = k.type === "text" && k.multiline;
  const label = (
    <span className="flex min-w-0 flex-col">
      <span className="flex items-center gap-1.5 text-sm">
        {text.label}
        {changed && <span aria-hidden="true" className="size-1.5 rounded-full bg-primary" />}
      </span>
      {text.help && <span className="text-xs leading-snug text-muted-foreground">{text.help}</span>}
    </span>
  );
  if (multiline) {
    return (
      <label className="flex flex-col gap-2 px-4 py-3">
        {label}
        <textarea
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          rows={6}
          className={cn(inputClass, "h-auto resize-y py-2 font-mono text-xs leading-relaxed")}
        />
      </label>
    );
  }
  return (
    <div className="flex min-h-14 items-center justify-between gap-4 px-4 py-2">
      {label}
      <div className="w-40 shrink-0">
        {(k.type === "number" || k.type === "integer") && typeof value === "number" && (
          <NumberField
            label={text.label}
            hideLabel
            value={value}
            min={k.min}
            max={k.max}
            step={k.type === "number" ? k.step : 1}
            unit={k.type === "number" ? k.unit : undefined}
            digits={k.type === "number" && k.step < 0.1 ? 2 : 1}
            onCommit={(v) => onChange(k.type === "integer" ? Math.round(v) : v)}
          />
        )}
        {k.type === "choice" && (
          <Select value={typeof value === "string" ? value : ""} onValueChange={onChange}>
            <SelectTrigger aria-label={text.label}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {k.options.map((o) => (
                <SelectItem key={o} value={o}>
                  {o}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {k.type === "text" && !k.multiline && (
          <Input aria-label={text.label} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} />
        )}
      </div>
    </div>
  );
}
