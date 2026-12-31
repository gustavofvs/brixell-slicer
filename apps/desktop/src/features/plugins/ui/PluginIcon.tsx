import { useEffect, useState } from "react";
import { PartPicture } from "@/components/ui/gallery-card";
import { pluginPicture, tintOf, wallOf } from "@/lib/shelf";
import { cn } from "@/lib/utils";
import { pluginApi } from "../api";
import type { Installed } from "../types";

const TYPES: Record<string, string> = { png: "image/png", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg", svg: "image/svg+xml" };

/** The plugin's own picture as an address an `<img>` can show, or null while it loads or when there is none. */
function useIcon(plugin?: Installed): string | null {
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
  return url;
}

/** The plugin's picture, or its first letter. As an `<img>`, an SVG cannot run anything. */
export function PluginIcon({ plugin, name, className }: { plugin?: Installed; name: string; className?: string }) {
  const url = useIcon(plugin);
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-foreground/[0.07] text-lg font-semibold", className)}
    >
      {url ? <img src={url} alt="" draggable={false} className="size-full object-cover" /> : name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/**
 * The picture on top of a plugin's card. Ours show what they make; the others
 * show their icon on a wall of its own color, which is the icon itself out of
 * focus. Off, the lights are out.
 */
export function PluginCover({ plugin, name, lit }: { plugin?: Installed; name: string; lit: boolean }) {
  const ours = plugin?.official ? pluginPicture(plugin.manifest.id) : null;
  return (
    <div className={cn("size-full transition-[filter,opacity] duration-300 ease-out", !lit && "opacity-65 saturate-[0.15]")}>
      {ours ? <PartPicture picture={ours} /> : <IconCover plugin={plugin} name={name} />}
    </div>
  );
}

function IconCover({ plugin, name }: { plugin?: Installed; name: string }) {
  const url = useIcon(plugin);
  const tint = tintOf(name);
  if (!url)
    return (
      <span className="flex size-full items-center justify-center font-display text-8xl font-medium" style={{ background: wallOf(tint), color: tint }}>
        {name.trim().charAt(0).toUpperCase()}
      </span>
    );
  return (
    <div className="relative flex size-full items-center justify-center">
      <img src={url} alt="" draggable={false} className="absolute inset-0 size-full scale-[2.4] object-cover opacity-55 blur-2xl dark:opacity-70" />
      <img
        src={url}
        alt=""
        draggable={false}
        className="relative h-[52%] rounded-[24%] shadow-pop transition-transform duration-300 ease-out group-hover:scale-[1.05] motion-reduce:transition-none"
      />
    </div>
  );
}
