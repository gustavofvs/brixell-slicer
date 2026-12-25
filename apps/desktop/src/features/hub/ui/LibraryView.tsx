import emptyLibraryDark from "@/assets/banners/empty-library-dark.webp";
import emptyLibraryLight from "@/assets/banners/empty-library-light.webp";
import emptyQueueDark from "@/assets/banners/empty-queue-dark.webp";
import emptyQueueLight from "@/assets/banners/empty-queue-light.webp";
import { Plus, Trash2 } from "@/components/icons";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useHub } from "../HubContext";
import type { CatalogSummary } from "../types";
import { ModelCard } from "./ModelCard";
import { Notice } from "./Notice";

interface LibraryViewProps {
  queueOnly: boolean;
  /** Text typed in the search box at the top of the screen. */
  filter: string;
  importingId: number | null;
  onImport: (summary: CatalogSummary) => void;
  onExplore: () => void;
}

const EMPTY_LIBRARY = { light: emptyLibraryLight, dark: emptyLibraryDark };
const EMPTY_QUEUE = { light: emptyQueueLight, dark: emptyQueueDark };

export function LibraryView({ queueOnly, filter, importingId, onImport, onExplore }: LibraryViewProps) {
  const { library, selectedId, batchIds, openModel, toggleBatch, toggleFavorite, toggleQueue, createCollection, deleteCollection } = useHub();

  const [selectedCollection, setSelectedCollection] = useState<string>("all");
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);

  const items = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return library.savedThings.filter((s) => {
      if (queueOnly && !s.inPrintQueue) return false;
      if (!queueOnly && selectedCollection !== "all") {
        const col = library.collections.find((c) => c.id === selectedCollection);
        if (!col || !col.thingIds.includes(s.summary.id)) return false;
      }
      if (!q) return true;
      return s.summary.title.toLowerCase().includes(q) || s.summary.creator.toLowerCase().includes(q) || String(s.summary.id).includes(q);
    });
  }, [library.savedThings, library.collections, queueOnly, selectedCollection, filter]);

  const active = library.collections.find((c) => c.id === selectedCollection);

  const removeCollection = async (id: string, name: string) => {
    const choice = await confirm({
      tone: "danger",
      title: t.warnings.deleteCollectionTitle(name),
      description: t.warnings.deleteCollectionDesc,
      choices: [
        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
        { id: "delete", label: t.warnings.deleteCollectionConfirm, variant: "destructive" },
      ],
    });
    if (choice !== "delete") return;
    setSelectedCollection("all");
    await deleteCollection(id);
  };

  return (
    <div className="flex flex-col gap-4">
      {!queueOnly && (library.savedThings.length > 0 || library.collections.length > 0) && (
        <div className="flex min-h-8 flex-wrap items-center gap-1.5">
          <CollectionChip active={!active} name={t.hub.collections.all} count={library.savedThings.length} onClick={() => setSelectedCollection("all")} />
          {library.collections.map((col) => (
            <CollectionChip
              key={col.id}
              active={active?.id === col.id}
              name={col.name}
              count={col.thingIds.length}
              onClick={() => setSelectedCollection(col.id)}
            />
          ))}
          <Popover open={creating} onOpenChange={setCreating}>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm">
                <Plus />
                {t.hub.collections.new}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newName.trim()) return;
                  void createCollection(newName.trim()).then((ok) => {
                    if (!ok) return;
                    setNewName("");
                    setCreating(false);
                  });
                }}
              >
                <Input
                  autoFocus
                  value={newName}
                  maxLength={60}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={t.hub.collections.newPlaceholder}
                  aria-label={t.hub.collections.newPlaceholder}
                />
                <Button type="submit" size="sm" disabled={!newName.trim()}>
                  {t.hub.collections.create}
                </Button>
              </form>
            </PopoverContent>
          </Popover>
          {active && (
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => void removeCollection(active.id, active.name)}>
              <Trash2 />
              {t.hub.collections.remove}
            </Button>
          )}
        </div>
      )}

      {items.length === 0 ? (
        filter.trim() !== "" ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{t.hub.emptyLocalSearch(filter.trim())}</p>
        ) : active ? (
          <p className="py-16 text-center text-sm text-muted-foreground">{t.hub.emptyCollection}</p>
        ) : (
          <Notice
            title={queueOnly ? t.hub.emptyQueue : t.hub.emptyLibrary}
            body={queueOnly ? t.hub.emptyQueueHint : t.hub.emptyLibraryHint}
            action={t.home.exploreModels}
            onAction={onExplore}
            art={queueOnly ? EMPTY_QUEUE : EMPTY_LIBRARY}
          />
        )
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(216px,1fr))] gap-x-4 gap-y-[22px]">
          {items.map((saved) => (
            <ModelCard
              key={saved.summary.id}
              summary={{ ...saved.summary, isFavorite: saved.isFavorite }}
              selected={selectedId === saved.summary.id}
              batchSelected={batchIds.includes(saved.summary.id)}
              inQueue={saved.inPrintQueue}
              importing={importingId === saved.summary.id}
              onOpen={(id) => void openModel(id)}
              onToggleBatch={toggleBatch}
              onToggleFavorite={(s) => void toggleFavorite(s)}
              onToggleQueue={(s) => void toggleQueue(s)}
              onImport={onImport}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function CollectionChip({ active, name, count, onClick }: { active: boolean; name: string; count: number; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" aria-pressed={active} onClick={onClick} className={cn("max-w-56 rounded-full border border-border px-3.5", active && "border-foreground/25 bg-accent text-foreground")}>
      <span className="truncate">{name}</span>
      <span className="text-xs font-normal text-muted-foreground tabular-nums">{count}</span>
    </Button>
  );
}
