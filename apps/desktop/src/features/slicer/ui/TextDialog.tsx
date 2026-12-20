import { Type } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { inputClass } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { t } from "@/i18n/pt-BR";
import { api, asAppError } from "../api";
import { errorMessage } from "../errors";
import { useSlicer } from "../SlicerContext";
import type { TextOptions } from "../types";
import { NumberField } from "./NumberField";

/** Who gets the text: a new part, or a part it is embossed on or engraved in. */
export interface TextTarget {
  id?: number;
}

type Mode = "new" | "emboss" | "engrave";

/** Fonts most computers have, tried in order before the first one listed. */
const PREFERRED = ["Helvetica Neue", "Helvetica", "Arial", "Segoe UI", "Inter", "DejaVu Sans"];

let fontsOnce: Promise<string[]> | null = null;
const loadFonts = () => (fontsOnce ??= api.fontFamilies().catch(() => []));

/** Orca's text tool (T): type, pick a font and size, and add it as a part or onto a part. */
export function TextDialog({ target, onClose }: { target: TextTarget | null; onClose: () => void }) {
  const { state, actions } = useSlicer();
  const object = target?.id !== undefined ? state.objects.find((o) => o.id === target.id) : undefined;
  const [fonts, setFonts] = useState<string[]>([]);
  const [opts, setOpts] = useState<TextOptions>({ text: "Brixell", font: "", size: 10, depth: 2, bold: true, italic: false });
  const [mode, setMode] = useState<Mode>("emboss");
  const [busy, setBusy] = useState(false);
  const put = (patch: Partial<TextOptions>) => setOpts((o) => ({ ...o, ...patch }));

  useEffect(() => {
    if (!target) return;
    void loadFonts().then((list) => {
      setFonts(list);
      setOpts((o) => (o.font ? o : { ...o, font: PREFERRED.find((f) => list.includes(f)) ?? list[0] ?? "sans-serif" }));
    });
  }, [target]);

  const effective: Mode = object ? mode : "new";
  const run = async () => {
    setBusy(true);
    try {
      await actions.addText(opts, effective === "new" || !object ? undefined : { id: object.id, kind: effective === "emboss" ? "part" : "negative" });
      toast.success(t.text.added);
      onClose();
    } catch (err) {
      toast.error(errorMessage(asAppError(err)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={target !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex w-[min(440px,94vw)] flex-col gap-4 overflow-y-auto p-6">
        <div className="flex flex-col gap-1 pr-8">
          <div className="flex items-center gap-2">
            <Type className="size-5 text-muted-foreground" />
            <DialogTitle>{t.text.title}</DialogTitle>
          </div>
          <DialogDescription>{t.text.description}</DialogDescription>
        </div>

        <label className="flex flex-col gap-1.5 text-sm">
          {t.text.text}
          <textarea
            className={`${inputClass} h-20 resize-none py-1.5`}
            value={opts.text}
            maxLength={200}
            onChange={(e) => put({ text: e.target.value })}
            autoFocus
          />
        </label>

        <div className="flex flex-col gap-1.5 text-sm">
          {t.text.font}
          <Select value={opts.font} onValueChange={(font) => put({ font })}>
            <SelectTrigger aria-label={t.text.font}>
              <SelectValue placeholder={t.text.loadingFonts} />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {fonts.map((f) => (
                <SelectItem key={f} value={f}>
                  <span style={{ fontFamily: f }}>{f}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <NumberField label={t.text.size} unit="mm" digits={1} min={1} max={200} step={0.5} value={opts.size} onCommit={(size) => put({ size })} />
          <NumberField label={t.text.depth} unit="mm" digits={1} min={0.2} max={50} step={0.2} value={opts.depth} onCommit={(depth) => put({ depth })} />
          <label className="flex items-center justify-between gap-2 text-sm">
            {t.text.bold}
            <Switch checked={opts.bold} onCheckedChange={(bold) => put({ bold })} />
          </label>
          <label className="flex items-center justify-between gap-2 text-sm">
            {t.text.italic}
            <Switch checked={opts.italic} onCheckedChange={(italic) => put({ italic })} />
          </label>
        </div>

        {object && (
          <div className="flex flex-col gap-1.5 text-sm">
            {t.text.where(object.name)}
            <Select value={mode} onValueChange={(m) => setMode(m as Mode)}>
              <SelectTrigger aria-label={t.text.where(object.name)}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(["emboss", "engrave", "new"] as const).map((m) => (
                  <SelectItem key={m} value={m}>
                    {t.text.modes[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{t.text.modeHints[mode]}</p>
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button variant="ghost" className="rounded-full" onClick={onClose}>
            {t.text.cancel}
          </Button>
          <Button className="rounded-full px-5" onClick={() => void run()} disabled={busy || !opts.text.trim() || !opts.font}>
            <Type />
            {t.text.add}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
