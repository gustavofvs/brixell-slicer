import { toast } from "sonner";
import { t } from "@/i18n/pt-BR";
import { asAppError } from "../api";

/** Runs a project save and reports it in a toast; a cancelled dialog says nothing. */
export async function saveWithToast(run: () => Promise<boolean>): Promise<void> {
  try {
    if (await run()) toast.success(t.launcher.projectSaved);
  } catch (err) {
    toast.error(t.launcher.projectSaveFailed, { description: asAppError(err).detail });
  }
}
