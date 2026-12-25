import { open } from "@tauri-apps/plugin-dialog";
import { Check, Search, X } from "@/components/icons";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { getLocale } from "@/lib/locale";
import { cn } from "@/lib/utils";
import { useBrixellAccount } from "../accounts/BrixellAccount";
import { Notice } from "../hub/ui/Notice";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { useSlicer } from "../slicer/SlicerContext";
import type { AppError } from "../slicer/types";
import { communityApi, type ExampleView, type GalleryPage, type SharedItem, type SharedView, type Sort } from "./api";
import { useExamples } from "./exampleWords";
import { Examples } from "./Examples";
import { CreatorHeader, CreatorPlugins } from "./CreatorPage";
import { showCreator, useCreatorShown } from "./shownCreator";
import { PublishDialog } from "./PublishDialog";
import { SetupCard } from "./SetupCard";
import { SetupDetail } from "./SetupDetail";

const TYPING_MS = 300;

/** Settings people shared for everyone: find one, look at what it changes, use it, share yours. */
export function CommunityScreen() {
  const { state } = useSlicer();
  const { account, signIn } = useBrixellAccount();
  const machine = state.setup?.machine.name ?? null;
  const defs = state.setup?.settings ?? [];
  const staff = account.kind === "signedIn" && account.staff;
  const signedIn = account.kind === "signedIn";
  const off = account.kind === "off";
  const me = signedIn ? account.username : null;
  const creator = useCreatorShown();
  const own = creator !== null && creator === me;

  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("top");
  const [mine, setMine] = useState(false);
  const [onlyPrinter, setOnlyPrinter] = useState(true);
  const [found, setPage] = useState<(GalleryPage & { of: string | null }) | null>(null);
  // What was found for the gallery is not what this creator shared.
  const page = found?.of === creator ? found : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<AppError | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [file, setFile] = useState<SharedView | null>(null);
  const [example, setExample] = useState<ExampleView | null>(null);
  const [publishing, setPublishing] = useState(false);

  // Answers may arrive out of order; only the newest question counts.
  const asked = useRef(0);
  const load = useCallback(
    async (offset: number) => {
      const turn = ++asked.current;
      setLoading(true);
      setError(null);
      try {
        const next = await communityApi.gallery(
          creator !== null
            ? { printer: null, query: "", sort: "top", mine: false, author: creator, offset }
            : { printer: onlyPrinter && !mine ? machine : null, query, sort, mine: mine && signedIn, offset },
        );
        if (turn !== asked.current) return;
        setPage((old) => {
          if (offset === 0 || old?.of !== creator) return { ...next, of: creator };
          const known = new Set(old.items.map((i) => i.id));
          return { ...next, of: creator, items: [...old.items, ...next.items.filter((i) => !known.has(i.id))], skipped: old.skipped + next.skipped };
        });
      } catch (e) {
        if (turn === asked.current) setError(asAppError(e));
      } finally {
        if (turn === asked.current) setLoading(false);
      }
    },
    [creator, machine, onlyPrinter, mine, query, sort, signedIn],
  );

  useEffect(() => {
    const id = setTimeout(() => setQuery(text.trim()), TYPING_MS);
    return () => clearTimeout(id);
  }, [text]);

  useEffect(() => {
    if (off || account.kind === "checking") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the loading state while the server answers
    void load(0);
  }, [load, off, account.kind]);

  const withAccount = async (run: () => Promise<void>) => {
    if (signedIn || (await signIn())) await run();
  };

  const patch = (id: string, change: (i: SharedItem) => SharedItem) =>
    setPage((p) => p && { ...p, items: p.items.map((i) => (i.id === id ? change(i) : i)) });

  const like = (item: SharedItem) => {
    const flip = (i: SharedItem) => ({ ...i, liked: !i.liked, likes: i.likes + (i.liked ? -1 : 1) });
    void withAccount(async () => {
      patch(item.id, flip);
      try {
        await communityApi.like(item.id, !item.liked);
      } catch (e) {
        patch(item.id, flip);
        toast.error(errorMessage(asAppError(e)));
      }
    });
  };

  const openFile = async () => {
    try {
      const path = await open({ multiple: false, filters: [{ name: t.community.fileType, extensions: ["json"] }] });
      if (typeof path === "string") setFile(await communityApi.readFile(path));
    } catch (e) {
      toast.error(errorMessage(asAppError(e)));
    }
  };

  const ours = useExamples(machine);
  const words = query.toLocaleLowerCase(getLocale()).split(/\s+/);
  const examples =
    creator !== null || mine || sort === "reported"
      ? []
      : ours.filter(({ setup }) => words.every((w) => `${setup.name} ${setup.description} brixell`.toLocaleLowerCase(getLocale()).includes(w)));

  const items = page?.items ?? [];
  // What people shared comes first; without any, ours do.
  // Only once the server has answered: they would jump to the top under the pointer.
  const showExamples = examples.length > 0 && (off || error !== null || page !== null);
  const lead = showExamples && items.length === 0;
  const opened = items.find((i) => i.id === openId) ?? null;
  const filtered = query !== "" || mine || onlyPrinter;
  const clear = () => {
    setText("");
    setQuery("");
    setMine(false);
    setOnlyPrinter(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {creator !== null ? (
        <CreatorHeader key={creator} name={creator} own={own} onPublish={() => setPublishing(true)} onBack={() => showCreator(null)} />
      ) : (
      <div className="flex flex-col gap-4 px-8 pt-6 pb-4">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
          <div className="min-w-0">
            <h1 className="text-[clamp(2rem,3.2vw,2.75rem)] leading-none font-medium tracking-[-0.05em]">{t.community.title}</h1>
            <p className="mt-3 text-sm text-muted-foreground">{t.community.subtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" className="rounded-full" onClick={() => void openFile()}>
              {t.community.openFile}
            </Button>
            {me && (
              <Button variant="outline" className="rounded-full" onClick={() => showCreator(me)}>
                {t.community.myPage}
              </Button>
            )}
            {!off && (
              <Button className="rounded-full" disabled={!state.setup} onClick={() => setPublishing(true)}>
                {t.community.publish}
              </Button>
            )}
          </div>
        </div>

        {!off && (
          <div className="flex flex-wrap items-center gap-2">
            <div role="search" className="relative w-[min(100%,360px)]">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t.community.search} aria-label={t.community.search} className="rounded-full pr-9 pl-10" />
              {text !== "" && (
                <Button variant="ghost" size="icon-xs" aria-label={t.community.clearSearch} className="absolute top-1/2 right-1.5 -translate-y-1/2" onClick={() => setText("")}>
                  <X />
                </Button>
              )}
            </div>
            <Chip on={onlyPrinter && !mine} disabled={mine} label={t.community.myPrinter} onClick={() => setOnlyPrinter((v) => !v)} />
            {signedIn && <Chip on={mine} label={t.community.mine} onClick={() => setMine((v) => !v)} />}
            <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
              <SelectTrigger className="ml-auto w-auto rounded-full" aria-label={t.community.sort}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="top">{t.community.sortTop}</SelectItem>
                <SelectItem value="new">{t.community.sortNew}</SelectItem>
                {staff && <SelectItem value="reported">{t.community.reported}</SelectItem>}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      )}

      <ScrollArea className="min-h-0 flex-1">
        <div className="px-8 pt-2 pb-16">
          {lead && <Examples list={examples} defs={defs} grid={GRID} onOpen={setExample} />}
          {off ? (
            <Notice title={t.community.offTitle} body={t.community.offText} action={t.community.openFile} onAction={() => void openFile()} />
          ) : error && items.length === 0 ? (
            <Notice title={t.community.failed} body={errorMessage(error)} action={t.community.retry} onAction={() => void load(0)} />
          ) : page === null ? (
            <div role="status" className={GRID}>
              <span className="sr-only">{t.community.loading}</span>
              {Array.from({ length: 6 }, (_, i) => (
                <div key={i} className="h-56 animate-pulse rounded-2xl bg-foreground/[0.05]" />
              ))}
            </div>
          ) : items.length === 0 ? (
            creator !== null ? (
              own ? (
                <Notice title={t.community.creator.emptyOwn} body={t.community.creator.emptyOwnText} action={t.community.publish} onAction={() => setPublishing(true)} />
              ) : (
                <p className="text-sm text-muted-foreground">{t.community.creator.empty}</p>
              )
            ) : filtered ? (
              <Notice title={t.community.noMatchTitle} body={t.community.noMatchText} action={t.community.clearFilters} onAction={clear} />
            ) : (
              <Notice title={t.community.emptyTitle} body={t.community.emptyText} action={t.community.publish} onAction={() => setPublishing(true)} />
            )
          ) : (
            <div aria-busy={loading} className={cn("transition-opacity duration-150", loading && "opacity-60")}>
              {creator !== null && <h2 className="mb-4 text-lg font-medium tracking-tight">{t.community.creator.settings}</h2>}
              <div className={GRID}>
                {items.map((item) => (
                  <SetupCard key={item.id} item={item} defs={defs} onOpen={() => setOpenId(item.id)} onLike={() => like(item)} onAuthor={creator === null ? () => showCreator(item.author) : undefined} />
                ))}
              </div>
              {page.next !== null && (
                <div className="mt-6 flex justify-center">
                  {loading ? (
                    <InlineLoader size="sm" label={t.community.loading} />
                  ) : (
                    <Button variant="outline" size="sm" onClick={() => void load(page.next!)}>
                      {t.community.more}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          {error && items.length > 0 && (
            <p role="alert" className="mt-4 text-center text-sm text-destructive">
              {errorMessage(error)}
            </p>
          )}
          {showExamples && !lead && (
            <div className="mt-12">
              <Examples list={examples} defs={defs} grid={GRID} onOpen={setExample} />
            </div>
          )}
          {creator !== null && <CreatorPlugins name={creator} />}
          {!off && page && page.skipped > 0 && <p className="mt-4 text-center text-xs text-muted-foreground">{t.community.skipped(page.skipped)}</p>}
        </div>
      </ScrollArea>

      {(opened ?? file) && (
        <SetupDetail
          key={opened?.id ?? "file"}
          item={opened}
          view={(opened ?? file)!}
          defs={defs}
          staff={staff}
          onLike={() => opened && like(opened)}
          onAuthor={(name) => {
            setOpenId(null);
            showCreator(name);
          }}
          withAccount={withAccount}
          onChanged={() => {
            if (opened) void load(0);
          }}
          onClose={() => {
            setOpenId(null);
            setFile(null);
          }}
        />
      )}
      {example && (
        <SetupDetail
          key={`example-${example.id}`}
          item={null}
          view={example}
          example={example.id}
          defs={defs}
          staff={false}
          onLike={() => undefined}
          onAuthor={() => undefined}
          withAccount={withAccount}
          onChanged={() => undefined}
          onClose={() => setExample(null)}
        />
      )}
      {publishing && <PublishDialog onClose={() => setPublishing(false)} onPublished={() => void load(0)} />}
    </div>
  );
}

const GRID = "grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4";

/** On/off filter: a check shows it is on, so the state never depends on color alone. */
function Chip({ on, label, disabled, onClick }: { on: boolean; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Button size="sm" variant="outline" aria-pressed={on} disabled={disabled} onClick={onClick} className={cn("rounded-full", on && "border-foreground/30 bg-accent dark:bg-white/[0.1]")}>
      {on && <Check className="size-3.5" />}
      {label}
    </Button>
  );
}
