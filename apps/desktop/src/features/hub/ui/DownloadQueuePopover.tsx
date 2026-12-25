import { ArrowDownToLine, Loader2, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { useHub } from "../HubContext";

export function DownloadQueuePopover() {
  const { downloads, cancelDownload } = useHub();
  const list = Object.values(downloads);
  if (list.length === 0) return null;

  return (
    <Popover>
      <Hint label={t.hub.downloads.title}>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="gap-1.5 tabular-nums">
            <Loader2 className="size-3.5 animate-spin text-primary" />
            <span>{list.length}</span>
          </Button>
        </PopoverTrigger>
      </Hint>
      <PopoverContent align="end" className="w-80">
        <p className="mb-2 text-xs font-semibold text-muted-foreground">{t.hub.downloads.title}</p>
        <ul className="flex flex-col gap-2">
          {list.map((d) => {
            const pct = d.totalBytes && d.totalBytes > 0 ? Math.min(100, Math.round((d.downloadedBytes / d.totalBytes) * 100)) : null;
            return (
              <li key={d.taskId} className="rounded-lg border border-border bg-muted/40 p-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">{d.fileName}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`${t.hub.downloads.cancel}: ${d.fileName}`}
                    onClick={() => cancelDownload(d.taskId)}
                  >
                    <X />
                  </Button>
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-2xs text-muted-foreground tabular-nums">
                  <ArrowDownToLine className="size-3 shrink-0" />
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-150"
                      style={{ width: `${pct ?? 35}%` }}
                    />
                  </div>
                  <span>{pct !== null ? `${pct}%` : "…"}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
