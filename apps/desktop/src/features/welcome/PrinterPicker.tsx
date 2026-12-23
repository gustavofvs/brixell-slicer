import { Check, Printer, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioCard, RadioGroup } from "@/components/ui/radio-group";
import { t } from "@/i18n/pt-BR";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ProviderLogo } from "../accounts/ProviderLogo";
import type { ProviderId } from "../accounts/providers";
import type { MachineInfo } from "../slicer/types";
import { printerPhoto } from "../slicer/ui/printerPhoto";
import { groupPrinters, searchPrinters, standardNozzle, vendorOf, type PrinterModel } from "./printerModels";

const LOGOS: Record<string, ProviderId> = { Anycubic: "anycubic", "Bambu Lab": "bambu" };
/** With fewer models than this everything is in sight and a search field only takes room. */
const SEARCH_FROM = 7;

const L = t.lesson.picker;

interface Props {
  printers: readonly MachineInfo[];
  /** Profile in use. */
  value: string | undefined;
  onChange: (name: string) => void;
  className?: string;
}

/** Every printer the app knows, by maker, with its photo; then the nozzle on it. */
export function PrinterPicker({ printers, value, onChange, className }: Props) {
  const models = useMemo(() => groupPrinters(printers), [printers]);
  const vendors = useMemo(() => [...new Set(models.map((m) => m.vendor))], [models]);
  const machine = printers.find((m) => m.name === value);
  const chosen = machine && models.find((m) => m.model === machine.model && m.vendor === vendorOf(machine));
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const vendor = picked ?? chosen?.vendor ?? vendors[0];
  const searching = query.trim() !== "";
  const shown = searching ? searchPrinters(models, query) : models.filter((m) => m.vendor === vendor);

  return (
    <div className={cn("flex min-h-0 flex-col gap-4", className)}>
      {(vendors.length > 1 || models.length >= SEARCH_FROM) && (
        <div className="flex flex-wrap items-center gap-2">
          {vendors.length > 1 &&
            vendors.map((v) => {
              const active = !searching && v === vendor;
              const logo = LOGOS[v];
              return (
                <Button
                  key={v}
                  variant={active ? "default" : "secondary"}
                  aria-pressed={active}
                  onClick={() => {
                    setPicked(v);
                    setQuery("");
                  }}
                >
                  {logo && <ProviderLogo id={logo} className="size-4" />}
                  {v || L.otherVendor}
                </Button>
              );
            })}
          {models.length >= SEARCH_FROM && (
            <label className="relative ml-auto min-w-40 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={L.search} aria-label={L.search} className="rounded-full pl-9" />
            </label>
          )}
        </div>
      )}

      {shown.length === 0 ? (
        <p role="status" className="py-8 text-sm text-pretty text-muted-foreground">
          {models.length === 0 ? L.empty : L.notFound(query.trim())}
        </p>
      ) : (
        <RadioGroup
          aria-label={L.label}
          value={chosen ? `${chosen.vendor}/${chosen.model}` : ""}
          onValueChange={(key) => {
            const next = models.find((m) => `${m.vendor}/${m.model}` === key);
            if (next) onChange(standardNozzle(next).name);
          }}
          className="scroll-fade -mx-1 min-h-0 grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] content-start gap-3 overflow-y-auto px-1 py-2"
        >
          {shown.map((m) => (
            <ModelCard key={`${m.vendor}/${m.model}`} printer={m} />
          ))}
        </RadioGroup>
      )}

      {chosen && chosen.nozzles.length > 1 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span id="picker-nozzle" className="text-sm font-medium">
            {L.nozzle}
          </span>
          <RadioGroup aria-labelledby="picker-nozzle" value={value ?? ""} onValueChange={onChange} className="flex gap-1.5">
            {chosen.nozzles.map((n) => (
              <RadioCard key={n.name} value={n.name} className="rounded-full px-3.5 py-1.5 text-sm tabular-nums data-[state=checked]:border-foreground/60 dark:data-[state=checked]:border-white/50">
                {L.nozzleSize(formatNumber(n.nozzleDiameter, 1))}
              </RadioCard>
            ))}
          </RadioGroup>
          <span className="text-xs text-muted-foreground">{L.nozzleHint}</span>
        </div>
      )}
    </div>
  );
}

function ModelCard({ printer }: { printer: PrinterModel }) {
  const photo = printerPhoto(printer.model);
  const [w, d] = printer.bedSize;
  return (
    <RadioCard
      value={`${printer.vendor}/${printer.model}`}
      className="gap-0 rounded-2xl p-2 data-[state=checked]:border-foreground/70 dark:data-[state=checked]:border-white/60"
    >
      <span className="flex aspect-[5/4] w-full items-center justify-center overflow-hidden rounded-xl">
        {photo ? (
          <img
            src={photo.src}
            alt=""
            loading="lazy"
            draggable={false}
            className="size-full object-contain p-1 transition-transform duration-200 ease-out group-hover/radio:scale-[1.04]"
          />
        ) : (
          <Printer aria-hidden="true" className="size-9 text-muted-foreground" strokeWidth={1.25} />
        )}
      </span>
      <span className="px-1 pt-1.5 text-sm leading-tight font-semibold tracking-[-0.01em]">{printer.label}</span>
      <span className="px-1 pb-0.5 text-xs text-muted-foreground tabular-nums">{L.bed(formatNumber(w), formatNumber(d), formatNumber(printer.maxHeight))}</span>
      <span
        aria-hidden="true"
        className="absolute top-2.5 right-2.5 flex size-5 scale-90 items-center justify-center rounded-full bg-foreground text-background opacity-0 transition-[opacity,transform] duration-150 group-data-[state=checked]/radio:scale-100 group-data-[state=checked]/radio:opacity-100"
      >
        <Check className="size-3" strokeWidth={3} />
      </span>
    </RadioCard>
  );
}
