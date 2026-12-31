import { GALLERY, GalleryCard, PartPicture } from "@/components/ui/gallery-card";
import { t } from "@/i18n";
import { setupPicture } from "@/lib/shelf";
import type { SettingDef } from "../slicer/types";
import type { ExampleView } from "./api";
import { Facts } from "./SetupCard";

/** Setups of ours to learn from, apart from what people shared: no likes and no counted prints. */
export function Examples({ list, defs, onOpen }: { list: ExampleView[]; defs: readonly SettingDef[]; onOpen: (e: ExampleView) => void }) {
  return (
    <section className="flex flex-col gap-5">
      <div>
        <h2 className="text-xl font-medium tracking-tight">{t.community.examples.title}</h2>
        <p className="mt-1 max-w-[72ch] text-sm text-pretty text-muted-foreground">{t.community.examples.hint}</p>
        {/* Said once for all of them; each one says it again when opened. */}
        <p className="text-sm text-muted-foreground">{t.community.examples.notPrintedShort}.</p>
      </div>
      <div className={GALLERY}>
        {list.map((e) => (
          <GalleryCard key={e.id} name={e.setup.name} onOpen={() => onOpen(e)} picture={<PartPicture picture={setupPicture(e, e.id)} />} description={e.setup.description}>
            <Facts view={e} defs={defs} />
          </GalleryCard>
        ))}
      </div>
    </section>
  );
}
