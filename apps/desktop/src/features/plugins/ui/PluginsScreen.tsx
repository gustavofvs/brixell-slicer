import { open } from "@tauri-apps/plugin-dialog";
import { Check, ChevronDown, Search, X } from "@/components/icons";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n";
import { inDesktopApp } from "@/lib/tauri";
import { getLocale } from "@/lib/locale";
import { Notice } from "../../hub/ui/Notice";
import { asAppError } from "../../slicer/api";
import { errorMessage } from "../../slicer/errors";
import type { AppError } from "../../slicer/types";
import { showCreator } from "../../community/shownCreator";
import { communityApi } from "../../community/api";
import { useSlicer } from "../../slicer/SlicerContext";
import { pluginApi, type Place } from "../api";
import { pluginHost } from "../runtime/host";
import type { Installed, Listed, Offer } from "../types";
import { usePlugins } from "../usePlugins";
import { attempt } from "./attempt";
import { CreatePlugin } from "./CreatePlugin";
import { KINDS, kindsOf, type Kind } from "./describe";
import { InstallDialog } from "./InstallDialog";
import { CardFrame, GRID, PluginCard } from "./PluginCard";
import { PluginDetail } from "./PluginDetail";

type Tab = "installed" | "catalog" | "create";

const linkOf = (l: Listed) => `https://github.com/${l.repository}/tree/${l.commit}${l.path ? `/${l.path}` : ""}`;

const matches = (words: string, ...texts: string[]) => {
  const all = texts.join(" ").toLocaleLowerCase(getLocale());
  return words
    .toLocaleLowerCase(getLocale())
    .split(/\s+/)
    .every((w) => all.includes(w));
};

/** Functions other people add to the app: what is installed, what there is to install and how to make one. */
export function PluginsScreen() {
  const { plugins, broken, error } = usePlugins();
  const [tab, setTab] = useState<Tab>("installed");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [offer, setOffer] = useState<{ offer: Offer; reviewed: boolean } | null>(null);
  const [linking, setLinking] = useState(false);
  const [reading, setReading] = useState(false);
  const desktop = inDesktopApp();

  const inspect = async (from: Place, listed?: Listed) => {
    setReading(true);
    const ok = await attempt(async () => {
      const found = await pluginApi.inspect(from);
      if (listed && found.manifest.id !== listed.id) throw { code: "pluginCatalog", detail: found.manifest.id };
      setOffer({ offer: found, reviewed: listed !== undefined });
    });
    setReading(false);
    return ok;
  };
  const fromFile = () =>
    attempt(async () => {
      const path = await open({ multiple: false, filters: [{ name: t.plugins.fileType, extensions: ["brixell-plugin", "zip"] }] });
      if (typeof path === "string") await inspect({ type: "file", path });
    });
  const fromFolder = () =>
    attempt(async () => {
      const path = await open({ directory: true, title: t.plugins.pickFolder });
      if (typeof path === "string") await inspect({ type: "folder", path });
    });

  const shown = useMemo(
    () =>
      (plugins ?? []).filter(
        ({ manifest: m }) =>
          (!kind || kindsOf(m).includes(kind)) && matches(query, m.name, m.description, m.author.name, ...m.contributes.printModes.map((x) => x.name)),
      ),
    [plugins, query, kind],
  );
  const opened = plugins?.find((p) => p.manifest.id === openId);
  const official = shown.filter((p) => p.official && !p.example);
  const examples = shown.filter((p) => p.example);
  const community = shown.filter((p) => !p.official);
  const filtered = query !== "" || kind !== null;
  const clear = () => {
    setQuery("");
    setKind(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-4 px-8 pt-6 pb-4">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="min-w-0">
            <h1 className="text-[clamp(2rem,3.2vw,2.75rem)] leading-none font-medium tracking-[-0.05em]">{t.plugins.title}</h1>
            <p className="mt-3 max-w-[60ch] text-sm text-pretty text-muted-foreground">{t.plugins.subtitle}</p>
          </div>
          <div className="flex items-center gap-3">
            {reading && <InlineLoader size="sm" label={t.plugins.reading} />}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button className="rounded-full" disabled={!desktop || reading}>
                  {t.plugins.add}
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem onSelect={() => setLinking(true)}>
                  {t.plugins.fromLink}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void fromFile()}>
                  {t.plugins.fromFile}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void fromFolder()}>
                  {t.plugins.fromFolder}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList aria-label={t.plugins.title}>
              {(["installed", "catalog", "create"] as const).map((v) => (
                <TabsTrigger key={v} value={v} aria-controls={undefined}>
                  {t.plugins.tabs[v]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {tab !== "create" && (
            <>
              <div role="search" className="relative w-[min(100%,300px)]">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t.plugins.search}
                  aria-label={t.plugins.search}
                  className="rounded-full pr-9 pl-10"
                />
                {query !== "" && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t.plugins.clearSearch}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2"
                    onClick={() => setQuery("")}
                  >
                    <X />
                  </Button>
                )}
              </div>
              {KINDS.map((k) => (
                <Button
                  key={k}
                  size="sm"
                  variant="outline"
                  aria-pressed={kind === k}
                  onClick={() => setKind(kind === k ? null : k)}
                  className="aria-pressed:border-foreground/30 aria-pressed:bg-accent dark:aria-pressed:bg-white/[0.1]"
                >
                  {kind === k && <Check className="size-3.5" />}
                  {t.plugins.kinds[k]}
                </Button>
              ))}
            </>
          )}
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="px-8 pt-2 pb-16">
          {tab === "create" ? (
            <CreatePlugin onExamples={() => setTab("catalog")} onFolder={() => void fromFolder()} onMade={(path) => inspect({ type: "folder", path })} />
          ) : tab === "catalog" ? (
            <div className="flex flex-col gap-9">
              {official.length > 0 && <Group title={t.plugins.official} hint={t.plugins.officialHint} list={official} onOpen={setOpenId} />}
              {examples.length > 0 && <Group title={t.plugins.examples.title} hint={t.plugins.examples.hint} list={examples} onOpen={setOpenId} />}
              <section className="flex flex-col gap-4">
                <Heading title={t.plugins.community} hint={t.plugins.communityHint} />
                <CatalogList
                  query={query}
                  kind={kind}
                  installed={plugins ?? []}
                  busy={reading}
                  onClear={clear}
                  onInstall={(l) => void inspect({ type: "link", link: linkOf(l) }, l)}
                  onOpen={setOpenId}
                />
              </section>
            </div>
          ) : !desktop ? (
            <Notice title={t.plugins.desktopTitle} body={t.plugins.desktopText} action={t.plugins.tabs.create} onAction={() => setTab("create")} />
          ) : error ? (
            <Notice title={t.plugins.loadFailed} body={errorMessage(error)} action={t.plugins.retry} onAction={() => void pluginHost.load()} />
          ) : plugins === null ? (
            <Loading />
          ) : shown.length === 0 && filtered ? (
            <Notice title={t.plugins.noMatch} body={t.plugins.noMatchText} action={t.plugins.clearFilters} onAction={clear} />
          ) : (
            <div className="flex flex-col gap-9">
              {official.length > 0 && <Group title={t.plugins.official} hint={t.plugins.officialHint} list={official} onOpen={setOpenId} />}
              {community.length > 0 ? (
                <Group title={t.plugins.community} hint={t.plugins.communityHint} list={community} onOpen={setOpenId} />
              ) : (
                !filtered && (
                  <section className="flex flex-col items-start gap-3">
                    <h2 className="text-lg font-medium tracking-tight">{t.plugins.community}</h2>
                    <p className="max-w-[60ch] text-sm text-pretty text-muted-foreground">{t.plugins.communityEmpty}</p>
                    <Button variant="outline" size="sm" onClick={() => setTab("catalog")}>
                      {t.plugins.seeCatalog}
                    </Button>
                  </section>
                )
              )}
              {examples.length > 0 && <Group title={t.plugins.examples.title} hint={t.plugins.examples.hint} list={examples} onOpen={setOpenId} />}
              {broken.length > 0 && (
                <section className="flex flex-col gap-3">
                  <h2 className="text-lg font-medium tracking-tight">{t.plugins.broken}</h2>
                  <ul className="flex flex-col gap-2">
                    {broken.map((b) => (
                      <li key={b.id} className="flex items-center justify-between gap-4 rounded-2xl border border-border p-4">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{b.id}</p>
                          <p className="selectable text-xs text-pretty text-muted-foreground">
                            {errorMessage(b)} {b.detail}
                          </p>
                        </div>
                        <Button size="sm" variant="destructive" onClick={() => void attempt(() => pluginHost.remove(b.id))}>
                          {t.plugins.remove}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      </ScrollArea>

      {opened && (
        <PluginDetail
          key={opened.manifest.id}
          plugin={opened}
          onClose={() => setOpenId(null)}
          onMade={(path) => {
            setOpenId(null);
            void inspect({ type: "folder", path });
          }}
        />
      )}
      {linking && (
        <LinkDialog
          busy={reading}
          onClose={() => setLinking(false)}
          onLink={(link) => void inspect({ type: "link", link }).then((ok) => ok && setLinking(false))}
        />
      )}
      {offer && (
        <InstallDialog
          {...offer}
          onClose={() => setOffer(null)}
          onDone={(p) => {
            setOffer(null);
            setTab("installed");
            setOpenId(p.manifest.id);
          }}
        />
      )}
    </div>
  );
}

function Loading() {
  return (
    <div role="status" className={GRID}>
      <span className="sr-only">{t.plugins.loading}</span>
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="h-44 animate-pulse rounded-2xl bg-foreground/[0.05]" />
      ))}
    </div>
  );
}

function Heading({ title, hint }: { title: string; hint: string }) {
  return (
    <div>
      <h2 className="text-lg font-medium tracking-tight">{title}</h2>
      <p className="mt-0.5 text-sm text-pretty text-muted-foreground">{hint}</p>
    </div>
  );
}

function Group({ title, hint, list, onOpen }: { title: string; hint: string; list: Installed[]; onOpen: (id: string) => void }) {
  return (
    <section className="flex flex-col gap-4">
      <Heading title={title} hint={hint} />
      <div className={GRID}>
        {list.map((p) => (
          <PluginCard key={p.manifest.id} plugin={p} onOpen={() => onOpen(p.manifest.id)} />
        ))}
      </div>
    </section>
  );
}

function CatalogList({
  query,
  kind,
  installed,
  busy,
  onClear,
  onInstall,
  onOpen,
}: {
  query: string;
  kind: Kind | null;
  installed: Installed[];
  busy: boolean;
  onClear: () => void;
  onInstall: (l: Listed) => void;
  onOpen: (id: string) => void;
}) {
  const [list, setList] = useState<Listed[] | null>(null);
  const [people, setPeople] = useState<Record<string, number>>({});
  const [error, setError] = useState<AppError | null>(null);
  const { dispatch } = useSlicer();
  const load = useCallback(async () => {
    setError(null);
    try {
      const { plugins, blocked } = await pluginApi.catalog();
      setList(plugins);
      // Only a nice thing to know: the list works without it.
      if (plugins.length > 0) communityApi.pluginPeople(plugins.map((p) => p.id)).then((n) => setPeople(n ?? {}), () => undefined);
      // Rust turned off what was found to do harm: show it.
      if (Object.keys(blocked).length > 0) void pluginHost.load();
    } catch (e) {
      setError(asAppError(e));
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the loading state while the list arrives
    void load();
  }, [load]);

  if (error) return <Notice title={t.plugins.catalogFailed} body={errorMessage(error)} action={t.plugins.retry} onAction={() => void load()} />;
  if (!list) return <Loading />;
  if (list.length === 0)
    return <Notice title={t.plugins.catalogEmpty} body={t.plugins.catalogEmptyText} action={t.plugins.retry} onAction={() => void load()} />;
  const shown = list.filter((l) => (!kind || l.adds.includes(kind)) && matches(query, l.name, l.description, l.author));
  if (shown.length === 0) return <Notice title={t.plugins.noMatch} body={t.plugins.noMatchText} action={t.plugins.clearFilters} onAction={onClear} />;
  return (
    <div className={GRID}>
      {shown.map((l) => {
        const have = installed.find((p) => p.manifest.id === l.id);
        const current = have?.manifest.version === l.version;
        return (
          <CardFrame
            key={l.id}
            name={l.name}
            author={t.plugins.by(l.author)}
            onAuthor={
              l.creator
                ? () => {
                    showCreator(l.creator!);
                    dispatch({ type: "setView", view: "community" });
                  }
                : undefined
            }
            note={people[l.id] ? <p className="text-xs text-muted-foreground tabular-nums">{t.plugins.people(people[l.id]!)}</p> : undefined}
            description={l.description}
            kinds={KINDS.filter((k) => l.adds.includes(k))}
            beta={l.beta}
            onOpen={() => (have && current ? onOpen(l.id) : onInstall(l))}
            corner={
              have && current ? (
                <span className="flex items-center gap-1 text-xs text-success">
                  <Check className="size-3.5" />
                  {t.plugins.installedTag}
                </span>
              ) : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => onInstall(l)}>
                  {have ? t.plugins.update : t.plugins.install}
                </Button>
              )
            }
          />
        );
      })}
    </div>
  );
}

function LinkDialog({ busy, onClose, onLink }: { busy: boolean; onClose: () => void; onLink: (link: string) => void }) {
  const [link, setLink] = useState("");
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (link.trim()) onLink(link.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.plugins.linkTitle}</DialogTitle>
            <DialogDescription>{t.plugins.linkText}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Input
              autoFocus
              aria-label={t.plugins.linkLabel}
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://github.com/…"
              spellCheck={false}
            />
          </DialogBody>
          <DialogFooter>
            {busy && <InlineLoader size="sm" label={t.plugins.reading} />}
            <Button variant="ghost" disabled={busy} onClick={onClose}>
              {t.plugins.cancel}
            </Button>
            <Button type="submit" disabled={busy || !link.trim()}>
              {t.plugins.next}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
