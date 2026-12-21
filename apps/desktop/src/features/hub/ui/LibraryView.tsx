import { FolderPlus, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Input } from "@/components/ui/input";
import { t } from "@/i18n/pt-BR";
import { useHub } from "../HubContext";
import { ModelCard } from "./ModelCard";

export function LibraryView({ queueOnly = false }: { queueOnly?: boolean }) {
  const {
    library,
    selectedId,
    batchIds,
    openModel,
    toggleBatch,
    toggleFavorite,
    toggleQueue,
    createCollection,
    deleteCollection,
  } = useHub();

  const [localFilter, setLocalFilter] = useState("");
  const [selectedCollection, setSelectedCollection] = useState<string>("all");
  const [newCollectionName, setNewCollectionName] = useState("");

  const items = useMemo(() => {
    const q = localFilter.trim().toLowerCase();
    return library.savedThings.filter((s) => {
      if (queueOnly && !s.inPrintQueue) return false;
      if (!queueOnly && selectedCollection !== "all") {
        const col = library.collections.find((c) => c.id === selectedCollection);
        if (!col || !col.thingIds.includes(s.summary.id)) return false;
      }
      if (!q) return true;
      return (
        s.summary.title.toLowerCase().includes(q) ||
        s.summary.creator.toLowerCase().includes(q) ||
        String(s.summary.id).includes(q)
      );
    });
  }, [library.savedThings, library.collections, queueOnly, selectedCollection, localFilter]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={localFilter}
            onChange={(e) => setLocalFilter(e.target.value)}
            placeholder={t.hub.searchLocalPlaceholder}
            className="pl-8"
          />
        </div>

        {!queueOnly && (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newCollectionName.trim()) return;
              void createCollection(newCollectionName.trim()).then(() => setNewCollectionName(""));
            }}
          >
            <Input
              value={newCollectionName}
              onChange={(e) => setNewCollectionName(e.target.value)}
              placeholder={t.hub.collections.newPlaceholder}
              className="w-44"
            />
            <Button type="submit" variant="outline" size="sm" disabled={!newCollectionName.trim()}>
              <FolderPlus className="size-4" />
              {t.hub.collections.create}
            </Button>
          </form>
        )}
      </div>

      {!queueOnly && library.collections.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="xs"
            variant={selectedCollection === "all" ? "default" : "outline"}
            onClick={() => setSelectedCollection("all")}
          >
            {t.hub.collections.all}
          </Button>
          {library.collections.map((col) => (
            <div key={col.id} className="inline-flex items-center">
              <Button
                size="xs"
                variant={selectedCollection === col.id ? "default" : "outline"}
                onClick={() => setSelectedCollection(col.id)}
              >
                {col.name} ({col.thingIds.length})
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`${t.toolbar.remove}: ${col.name}`}
                onClick={() => {
                  void (async () => {
                    const choice = await confirm({
                      tone: "danger",
                      title: t.warnings.deleteCollectionTitle(col.name),
                      description: t.warnings.deleteCollectionDesc,
                      choices: [
                        { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
                        { id: "delete", label: t.warnings.deleteCollectionConfirm, variant: "destructive" },
                      ],
                    });
                    if (choice !== "delete") return;
                    if (selectedCollection === col.id) setSelectedCollection("all");
                    await deleteCollection(col.id);
                  })();
                }}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}

      {items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border-strong px-6 py-12 text-center text-sm text-muted-foreground">
          {queueOnly ? t.hub.emptyQueue : t.hub.emptyLibrary}
        </p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
          {items.map((saved) => (
            <ModelCard
              key={saved.summary.id}
              summary={saved.summary}
              selected={selectedId === saved.summary.id}
              batchSelected={batchIds.includes(saved.summary.id)}
              inQueue={saved.inPrintQueue}
              onOpen={(id) => void openModel(id)}
              onToggleBatch={toggleBatch}
              onToggleFavorite={(s) => void toggleFavorite(s)}
              onToggleQueue={(s) => void toggleQueue(s)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
