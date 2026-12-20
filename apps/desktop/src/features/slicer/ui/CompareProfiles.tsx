import { GitCompareArrows } from "lucide-react";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n/pt-BR";
import { settingTexts } from "@/i18n/settings.pt-BR";
import { api } from "../api";
import type { ProfileKind } from "../types";

type Diff = { key: string; a: string | null; b: string | null };

/** A readable name for a profile key, when we have one. */
function labelOf(key: string): string {
  const fields = t.profiles.fields as Record<string, { label: string } | undefined>;
  return settingTexts[key]?.label ?? fields[key]?.label ?? key;
}

/** Orca's "Compare presets": two profiles side by side, only where they differ. */
export function CompareProfiles({
  open,
  kind,
  first,
  names,
  onClose,
}: {
  open: boolean;
  kind: ProfileKind;
  first: string;
  names: string[];
  onClose: () => void;
}) {
  const [second, setSecond] = useState<string>("");
  const [diff, setDiff] = useState<Diff[] | null>(null);
  const other = second || names.find((n) => n !== first) || "";

  useEffect(() => {
    if (!open || !other) return;
    let live = true;
    void api
      .compareProfiles(kind, first, other)
      .then((d) => live && setDiff(d))
      .catch(() => live && setDiff([]));
    return () => {
      live = false;
    };
  }, [open, kind, first, other]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[min(640px,86vh)] w-[min(820px,94vw)] max-w-none flex-col gap-4 p-6">
        <div className="flex flex-col gap-1 pr-8">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="size-5 text-muted-foreground" />
            <DialogTitle>{t.profiles.compare}</DialogTitle>
          </div>
          <DialogDescription>{t.profiles.compareHint}</DialogDescription>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 text-sm">
          <span className="text-muted-foreground">{t.profiles.setting}</span>
          <span className="truncate font-medium" title={first}>
            {first}
          </span>
          <Select value={other} onValueChange={setSecond}>
            <SelectTrigger aria-label={t.profiles.compareWith} className="rounded-full">
              <SelectValue placeholder={t.profiles.compareWith} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {names
                .filter((n) => n !== first)
                .map((n) => (
                  <SelectItem key={n} value={n}>
                    {n}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <ScrollArea className="min-h-0 flex-1 rounded-2xl border border-border">
          {diff === null ? (
            <p className="p-4 text-sm text-muted-foreground">{t.profiles.comparing}</p>
          ) : diff.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t.profiles.same}</p>
          ) : (
            <table className="w-full table-fixed text-xs">
              <tbody>
                {diff.map((d) => (
                  <tr key={d.key} className="border-b border-border/60 align-top last:border-0">
                    <th scope="row" className="w-1/3 px-3.5 py-2 text-left font-medium" title={d.key}>
                      {labelOf(d.key)}
                    </th>
                    <td className="selectable px-3.5 py-2 break-words whitespace-pre-wrap">{d.a ?? "—"}</td>
                    <td className="selectable px-3.5 py-2 break-words whitespace-pre-wrap">{d.b ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </ScrollArea>
        {diff && diff.length > 0 && <p className="text-xs text-muted-foreground">{t.profiles.differences(diff.length)}</p>}
      </DialogContent>
    </Dialog>
  );
}
