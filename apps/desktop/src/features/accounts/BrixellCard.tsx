import { CloudOff, Loader2, LogOut, Trash2, UserRound } from "@/components/icons";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { asAppError } from "../slicer/api";
import { errorMessage } from "../slicer/errors";
import { useBrixellAccount } from "./BrixellAccount";

async function askAndDelete(deleteAccount: () => Promise<void>) {
  const choice = await confirm({
    tone: "danger",
    title: t.accounts.brixellDeleteTitle,
    description: t.accounts.brixellDeleteText,
    choices: [
      { id: "cancel", label: t.warnings.cancel, variant: "ghost" },
      { id: "delete", label: t.accounts.brixellDelete, variant: "destructive" },
    ],
  });
  if (choice !== "delete") return;
  try {
    await deleteAccount();
    toast.success(t.accounts.brixellDeleted);
  } catch (e) {
    toast.error(errorMessage(asAppError(e)));
  }
}

/** The person's Brixell account: sign in, see the public name, leave or erase it. */
export function BrixellCard({ className }: { className?: string }) {
  const { account: a, signIn, cancelSignIn, signOut, deleteAccount, refresh } = useBrixellAccount();
  const error = a.kind === "unreachable" ? a.error : a.kind === "signedOut" ? a.error : null;
  const Icon = a.kind === "off" ? CloudOff : UserRound;
  return (
    <section aria-label={t.accounts.brixellTitle} className={cn("flex items-center gap-3 rounded-2xl bg-foreground/[0.04] px-4 py-3", className)}>
      <Icon className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{t.accounts.brixellTitle}</p>
        <p role={error ? "alert" : undefined} className={cn("text-xs text-pretty text-muted-foreground", error && "text-destructive")}>
          {error ??
            (a.kind === "off"
              ? t.accounts.brixellSoon
              : a.kind === "checking"
                ? t.accounts.checking
                : a.kind === "signedIn"
                  ? a.username
                    ? t.accounts.signedAs(a.username)
                    : t.accounts.brixellNoName
                  : a.kind === "signedOut" && a.waiting
                    ? t.accounts.brixellWaiting
                    : t.accounts.brixellHint)}
        </p>
      </div>
      {a.kind === "checking" && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label={t.accounts.checking} />}
      {a.kind === "unreachable" && (
        <Button size="sm" variant="outline" onClick={() => void refresh()}>
          {t.accounts.brixellRetry}
        </Button>
      )}
      {a.kind === "signedOut" &&
        (a.waiting ? (
          <Button size="sm" variant="outline" onClick={cancelSignIn}>
            <Loader2 className="animate-spin" />
            {t.accounts.brixellCancel}
          </Button>
        ) : (
          <Button size="sm" onClick={() => void signIn()}>
            {t.accounts.brixellSignIn}
          </Button>
        ))}
      {a.kind === "signedIn" && (
        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="outline" onClick={() => void signOut()}>
            <LogOut />
            {t.accounts.brixellSignOut}
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={t.accounts.brixellDelete} onClick={() => void askAndDelete(deleteAccount)}>
            <Trash2 />
          </Button>
        </div>
      )}
    </section>
  );
}
