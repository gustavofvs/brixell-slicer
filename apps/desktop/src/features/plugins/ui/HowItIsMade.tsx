import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n";
import { useBrixellAccount } from "../../accounts/BrixellAccount";
import { pluginApi } from "../api";
import type { Installed, Manifest } from "../types";
import { attempt } from "./attempt";

const FILES = ["main.js", "plugin.json"] as const;

type Raw = Record<string, unknown> & { contributes?: Record<string, { id: string }[]>; settings?: { key: string; options?: { value: string }[] }[] };

/**
 * The text of a plugin's own `plugin.json` for someone else's copy: their name,
 * and the words of the language they read. What they did not touch stays as
 * the author wrote it, fields and order included.
 */
export function ownManifest(text: string, shown: Manifest, name: string, author: string): string {
  const raw = JSON.parse(text) as Raw;
  const { contributes, settings } = raw;
  const words = (kind: "printModes" | "commands" | "panels", fields: string[]) => {
    const list: { id: string }[] = shown.contributes[kind];
    contributes?.[kind]?.forEach((x) => {
      const said = list.find((y) => y.id === x.id) as Record<string, unknown> | undefined;
      for (const f of fields) if (said?.[f] !== undefined) (x as Record<string, unknown>)[f] = said[f];
    });
  };
  words("printModes", ["name", "description"]);
  words("commands", ["title"]);
  words("panels", ["title"]);
  settings?.forEach((s) => {
    const said = shown.settings.find((x) => x.key === s.key);
    if (said) Object.assign(s, { label: said.label }, said.help && { help: said.help }, s.options && { options: said.options });
  });
  Object.assign(raw, { id: "{{id}}", name, version: "1.0.0", description: shown.description, author: { name: author } });
  // It is not at this address any more.
  delete raw.repository;
  return `${JSON.stringify(raw, null, 2)}\n`;
}

/** An example from the inside: its files, and a copy to change into one's own. */
export function HowItIsMade({ plugin, onMade }: { plugin: Installed; onMade: (folder: string) => void }) {
  const { id } = plugin.manifest;
  const { account } = useBrixellAccount();
  const [file, setFile] = useState<(typeof FILES)[number]>("main.js");
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useId();
  const x = t.plugins.examples;

  useEffect(() => {
    let gone = false;
    void attempt(async () => {
      const read = async (f: string) => [f, new TextDecoder().decode(await pluginApi.file(id, f))] as const;
      const all = await Promise.all(FILES.map(read));
      if (!gone) setTexts(Object.fromEntries(all));
    });
    return () => {
      gone = true;
    };
  }, [id]);

  const copy = () =>
    attempt(async () => {
      const parent = await open({ directory: true, title: t.plugins.create.pickParent });
      if (typeof parent !== "string") return;
      const author = (account.kind === "signedIn" && account.username) || t.plugins.create.someone;
      const folder = await pluginApi.copy(id, parent, name.trim(), ownManifest(texts["plugin.json"] ?? "", plugin.manifest, name.trim(), author));
      toast.success(t.plugins.create.made(folder));
      onMade(folder);
    });

  return (
    <>
      <Tabs value={file} onValueChange={(v) => setFile(v as typeof file)}>
        <TabsList aria-label={x.inside}>
          {FILES.map((f) => (
            <TabsTrigger key={f} value={f} aria-controls={undefined}>
              {f}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <pre tabIndex={0} aria-label={file} className="selectable max-h-80 overflow-auto rounded-xl bg-foreground/[0.045] p-3 font-mono text-xs leading-relaxed outline-none focus-visible:outline-2 focus-visible:outline-ring">
        {texts[file]}
      </pre>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void copy().finally(() => setBusy(false));
        }}
      >
        <label htmlFor={field} className="text-sm font-medium">
          {x.mine}
        </label>
        <div className="flex gap-2">
          <Input id={field} value={name} maxLength={50} placeholder={x.name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="outline" className="shrink-0" disabled={busy || name.trim().length < 2 || !texts["plugin.json"]}>
            {x.copy}
          </Button>
        </div>
        <p className="text-xs text-pretty text-muted-foreground">{x.copyHint}</p>
      </form>
    </>
  );
}
