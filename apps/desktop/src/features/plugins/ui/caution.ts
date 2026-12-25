import { confirm } from "@/components/ui/confirm";
import { t } from "@/i18n";
import { pluginHost } from "../runtime/host";
import type { Installed } from "../types";
import { attempt } from "./attempt";

const KEY = "brixell.plugins.cautioned";

function seen(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Turns a print mode on or off. The first time a plugin in beta goes on, the person reads what to be careful with. */
export async function switchMode({ manifest: m }: Installed, mode: string, on: boolean): Promise<void> {
  if (on && m.beta && !seen().includes(m.id)) {
    const answer = await confirm({
      title: t.plugins.betaTitle(m.name),
      description: m.caution ?? t.plugins.betaText,
      tone: "warning",
      choices: [
        { id: "cancel", label: t.plugins.cancel, variant: "ghost" },
        { id: "on", label: t.plugins.betaAccept },
      ],
    });
    if (answer !== "on") return;
    try {
      localStorage.setItem(KEY, JSON.stringify([...seen(), m.id]));
    } catch {
      // It asks again next time.
    }
  }
  await attempt(() => pluginHost.setMode(m.id, mode, on));
}
