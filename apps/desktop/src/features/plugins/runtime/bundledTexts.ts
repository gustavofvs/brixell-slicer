import { t } from "@/i18n";
import type { Installed } from "../types";

interface BundledTexts {
  name: string;
  description: string;
  caution?: string;
  modes: Record<string, { name: string; description: string } | undefined>;
  settings: Record<string, { label: string; help?: string; options?: Record<string, string> } | undefined>;
}

/** The plugins that ship with the app speak its language; the others keep the words of whoever wrote them. */
export function inThisLanguage(plugin: Installed): Installed {
  const words = (t.plugins.bundled as Record<string, BundledTexts | undefined>)[plugin.manifest.id];
  if (!plugin.official || !words) return plugin;
  const m = plugin.manifest;
  return {
    ...plugin,
    manifest: {
      ...m,
      name: words.name,
      description: words.description,
      ...(words.caution && { caution: words.caution }),
      contributes: { ...m.contributes, printModes: m.contributes.printModes.map((mode) => ({ ...mode, ...words.modes[mode.id] })) },
      settings: m.settings.map((s) => {
        const own = words.settings[s.key];
        if (!own) return s;
        const { options, ...rest } = own;
        return { ...s, ...rest, ...(options && "options" in s ? { options: s.options?.map((o) => ({ ...o, label: options[o.value] ?? o.label })) } : {}) } as typeof s;
      }),
    },
  };
}
