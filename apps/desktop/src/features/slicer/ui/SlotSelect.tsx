import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import type { AceSlot } from "../state";

/** The filament of an attached part or modifier: one of the slots, or whatever the part it belongs to prints with. */
export function SlotSelect({ value, own, slots, label, onChange }: { value?: number; own: number; slots: AceSlot[]; label: string; onChange: (slot?: number) => void }) {
  const dot = (slot: number) => (
    <span aria-hidden="true" className="size-3 shrink-0 rounded-full ring-1 ring-border-strong" style={{ background: slots[slot - 1]?.color }} />
  );
  return (
    <Select value={String(value ?? 0)} onValueChange={(v) => onChange(Number(v) || undefined)}>
      <SelectTrigger aria-label={label} className="w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="0">
          <span className="flex min-w-0 items-center gap-2">
            {dot(own)}
            <span className="truncate">{t.extras.sameFilament}</span>
          </span>
        </SelectItem>
        {slots.map((slot, i) => (
          <SelectItem key={i} value={String(i + 1)}>
            <span className="flex min-w-0 items-center gap-2">
              {dot(i + 1)}
              <span className="truncate">{t.partMenu.slot(i + 1, slot.filament.replace(/ @.*$/, ""))}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
