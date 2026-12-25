import { open } from "@tauri-apps/plugin-dialog";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, inputClass } from "@/components/ui/input";
import { t } from "@/i18n";
import { inDesktopApp } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useBrixellAccount } from "../../accounts/BrixellAccount";
import { pluginApi, STARTERS } from "../api";
import { attempt } from "./attempt";
import { KINDS, type Kind } from "./describe";

const DOCS = "https://github.com/gustavofvs/brixell-slicer/blob/main/docs/plugins";
const RAW = "https://raw.githubusercontent.com/gustavofvs/brixell-slicer/main/docs/plugins";
const FILES = ["brixell-integration/SKILL.md", "reference.md", "brixell.d.ts", "plugin.schema.json"];
const PRINTER = ["build-an-integration.md", "examples/bambu-a1-mini/plugin.json", "examples/bambu-a1-mini/main.js"];

/** What to paste in a chat with an AI. English, like the documents it points to; the idea stays as written. */
export function aiRequest(kind: Kind, name: string, idea: string): string {
  const links = [...FILES, ...(kind === "printer" ? PRINTER : [])].map((f) => `${RAW}/${f}`);
  return [
    `Write a Brixell Slicer plugin (kind: ${kind})${name ? ` named "${name}"` : ""} that does this:`,
    idea,
    "",
    "First read these and follow them exactly:",
    ...links,
    "",
    "If you cannot open one of them, stop and tell me which, so I can attach the file.",
    "Give me the complete plugin.json and main.js. Answer me, and write what people read in the app, in the language of the description above.",
  ].join("\n");
}

/** From an idea to a plugin that already runs: a folder to change by hand, or a request for an AI. */
export function CreatePlugin({ onExamples, onFolder, onMade }: { onExamples: () => void; onFolder: () => void; onMade: (path: string) => Promise<unknown> }) {
  const { account } = useBrixellAccount();
  const [kind, setKind] = useState<Kind>("printMode");
  const [name, setName] = useState("");
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const c = t.plugins.create;
  const described = idea.trim().length >= 10;
  const starter = STARTERS.find((k) => k === kind);

  const make = () =>
    attempt(async () => {
      if (!starter) return;
      const parent = await open({ directory: true, title: c.pickParent });
      if (typeof parent !== "string") return;
      const author = (account.kind === "signedIn" && account.username) || c.someone;
      const folder = await pluginApi.starter(parent, { kind: starter, name: name.trim(), idea: idea.trim(), author });
      toast.success(c.made(folder));
      await onMade(folder);
    });

  const copy = () =>
    navigator.clipboard.writeText(aiRequest(kind, name.trim(), idea.trim())).then(
      () => toast.success(c.copied, { description: c.copiedHint }),
      () => toast.error(t.community.creator.notCopied),
    );

  return (
    <div className="flex max-w-[68ch] flex-col gap-10">
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void make().finally(() => setBusy(false));
        }}
      >
        <div>
          <h2 className="text-lg font-medium tracking-tight">{c.title}</h2>
          <p className="mt-1 text-sm text-pretty text-muted-foreground">{c.intro}</p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onExamples}>
            {t.plugins.examples.see}
          </Button>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-idea`} className="text-sm font-medium">
            {c.idea}
          </label>
          <textarea
            id={`${id}-idea`}
            value={idea}
            maxLength={200}
            rows={2}
            placeholder={c.ideaPlaceholder}
            onChange={(e) => setIdea(e.target.value)}
            className={cn(inputClass, "h-auto resize-none py-2")}
          />
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{c.kind}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {KINDS.map((k) => (
              <label
                key={k}
                className="flex cursor-pointer flex-col rounded-2xl border border-border px-4 py-3 transition-colors duration-150 hover:border-foreground/25 has-checked:border-foreground/50 has-checked:bg-accent has-focus-visible:outline-2 has-focus-visible:outline-ring"
              >
                <input type="radio" name={`${id}-kind`} className="sr-only" checked={kind === k} onChange={() => setKind(k)} />
                <span className="text-sm font-medium">{t.plugins.kinds[k]}</span>
                <span className="text-xs text-pretty text-muted-foreground">{c.kinds[k]}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="text-sm font-medium">
            {c.name}
          </label>
          <Input id={`${id}-name`} value={name} maxLength={50} placeholder={c.namePlaceholder} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy || !inDesktopApp() || !starter || !described || name.trim().length < 2}>
            {c.make}
          </Button>
          <Button type="button" variant="outline" disabled={!described} onClick={() => void copy()}>
            {c.copy}
          </Button>
        </div>
        <p className="text-xs text-pretty text-muted-foreground">{starter ? c.makeHint : c.printerHint}</p>
      </form>

      <section className="flex flex-col gap-5">
        <h2 className="text-lg font-medium tracking-tight">{c.after}</h2>
        <ol className="flex flex-col gap-5">
          {c.steps.map((s, i) => (
            <li key={s.title} className="flex gap-4">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground/[0.07] text-sm font-semibold tabular-nums">{i + 1}</span>
              <div>
                <h3 className="text-base font-medium">{s.title}</h3>
                <p className="mt-1 text-sm text-pretty text-muted-foreground">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <a href={`${DOCS}/README.md`} target="_blank" rel="noopener noreferrer">
              {c.docs}
            </a>
          </Button>
          <Button variant="outline" asChild>
            <a href="https://github.com/gustavofvs/brixell-slicer/blob/main/CONTRIBUTING.md#publish-a-plugin" target="_blank" rel="noopener noreferrer">
              {c.publish}
            </a>
          </Button>
          <Button variant="outline" disabled={!inDesktopApp()} onClick={onFolder}>
            {t.plugins.fromFolder}
          </Button>
        </div>
      </section>
    </div>
  );
}
