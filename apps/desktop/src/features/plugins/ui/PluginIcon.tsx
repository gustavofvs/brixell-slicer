import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { pluginApi } from "../api";
import type { Installed } from "../types";

const TYPES: Record<string, string> = { png: "image/png", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml" };

/** The plugin's picture, or its first letter. As an `<img>`, an SVG cannot run anything. */
export function PluginIcon({ plugin, name, className }: { plugin?: Installed; name: string; className?: string }) {
  const id = plugin?.manifest.id;
  const path = plugin?.manifest.icon;
  const version = plugin?.manifest.version;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const type = TYPES[path?.split(".").pop()?.toLowerCase() ?? ""];
    if (!id || !path || !type) return;
    let made: string | null = null;
    let gone = false;
    void pluginApi.file(id, path).then(
      (bytes) => {
        if (gone) return;
        made = URL.createObjectURL(new Blob([bytes], { type }));
        setUrl(made);
      },
      () => {},
    );
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [id, path, version]);
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-foreground/[0.07] text-lg font-semibold", className)}
    >
      {url ? <img src={url} alt="" draggable={false} className="size-full object-cover" /> : name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
