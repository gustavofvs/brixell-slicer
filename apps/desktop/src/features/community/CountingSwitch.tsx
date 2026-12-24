import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { confirm } from "@/components/ui/confirm";
import { t } from "@/i18n/pt-BR";
import { cn } from "@/lib/utils";
import { useBrixellAccount } from "../accounts/BrixellAccount";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { communityApi } from "./api";
import { setCounting, useCounting } from "./counting";

/** Lets the person's prints and plugins count for who made them, or takes it all back. */
export function CountingSwitch({ className }: { className?: string }) {
  const { account } = useBrixellAccount();
  const on = useCounting() === true;
  if (account.kind === "off") return null;

  const change = async (next: boolean) => {
    if (next || account.kind !== "signedIn") return setCounting(next);
    const choice = await confirm({
      title: t.community.counting.offTitle,
      description: t.community.counting.offText,
      choices: [
        { id: "keep", label: t.community.counting.keep, variant: "ghost" },
        { id: "erase", label: t.community.counting.erase, variant: "destructive" },
        { id: "stop", label: t.community.counting.stop },
      ],
    });
    if (choice !== "erase" && choice !== "stop") return;
    if (choice === "erase") {
      try {
        await communityApi.forgetUses();
        toast.success(t.community.counting.erased);
      } catch (e) {
        // Still on, so that the person can try again.
        toast.error(errorMessage(asAppError(e)));
        return;
      }
    }
    setCounting(false);
  };

  return (
    <div className={cn("flex items-center justify-between gap-4 rounded-2xl bg-foreground/[0.04] px-4 py-3", className)}>
      <div className="min-w-0">
        <p className="text-sm font-medium">{t.community.counting.title}</p>
        <p className="text-xs text-pretty text-muted-foreground">{t.community.counting.hint}</p>
      </div>
      <Switch aria-label={t.community.counting.title} checked={on} onCheckedChange={(v) => void change(v)} />
    </div>
  );
}
