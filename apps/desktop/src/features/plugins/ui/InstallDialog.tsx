import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { t } from "@/i18n";
import { useBrixellAccount } from "../../accounts/BrixellAccount";
import { countPlugin, setCounting, useCounting } from "../../community/counting";
import { pluginHost } from "../runtime/host";
import type { Installed, Offer, PluginSource } from "../types";
import { attempt } from "./attempt";
import { Grants } from "./Grants";

export function sourceText(source: PluginSource): string {
  switch (source.type) {
    case "official":
      return t.plugins.source.official;
    case "file":
      return t.plugins.source.file;
    case "folder":
      return t.plugins.source.folder(source.path);
    case "github":
      return t.plugins.source.github(`${source.repository}${source.path ? `/${source.path}` : ""}`, source.commit.slice(0, 7));
  }
}

/** Who made it, where it came from and what it may do, before anything runs. */
export function InstallDialog({ offer, reviewed, onClose, onDone }: { offer: Offer; reviewed: boolean; onClose: () => void; onDone: (p: Installed) => void }) {
  const [busy, setBusy] = useState(false);
  const { manifest: m, installed, grants, added } = offer;
  const signedIn = useBrixellAccount().account.kind === "signedIn";
  const counted = useCounting();
  // Asked here only until the first yes or no; after that it is in the settings.
  const [ask] = useState(counted === null);
  const install = async () => {
    setBusy(true);
    await attempt(async () => {
      const p = await pluginHost.install(m.id, grants);
      if (reviewed) countPlugin(m.id, true);
      toast.success(installed ? t.plugins.updated(m.name) : t.plugins.installedToast(m.name));
      onDone(p);
    });
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{installed ? t.plugins.updateTitle(m.name) : t.plugins.installTitle(m.name)}</DialogTitle>
          <DialogDescription>{m.description}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-5">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t.plugins.author}</dt>
            <dd className="selectable truncate">{m.author.name}</dd>
            <dt className="text-muted-foreground">{t.plugins.version}</dt>
            <dd>{installed && installed !== m.version ? t.plugins.versionChange(installed, m.version) : m.version}</dd>
            <dt className="text-muted-foreground">{t.plugins.from}</dt>
            <dd className="selectable break-all">{sourceText(offer.source)}</dd>
          </dl>
          {(offer.manifest.beta || offer.manifest.caution) && (
            <p className="rounded-2xl bg-warning/12 p-3 text-sm text-pretty">
              <strong className="font-medium">{t.plugins.careful}</strong> {offer.manifest.caution ?? t.plugins.betaText}
            </p>
          )}
          {!reviewed && <p className="rounded-2xl bg-foreground/[0.045] p-3 text-sm text-pretty">{t.plugins.notReviewed}</p>}
          <section className="flex flex-col gap-3">
            <h3 className="text-sm font-semibold">{t.plugins.mayDo}</h3>
            <Grants grants={grants} added={installed ? added : []} />
          </section>
          {reviewed && signedIn && ask && (
            <label className="flex items-center justify-between gap-4 rounded-2xl bg-foreground/[0.045] p-3 text-sm">
              <span className="text-pretty">{t.plugins.countMe}</span>
              <Switch checked={counted === true} onCheckedChange={setCounting} />
            </label>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {t.plugins.cancel}
          </Button>
          <Button disabled={busy} onClick={() => void install()}>
            {installed ? t.plugins.update : t.plugins.install}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
