import { toast } from "sonner";
import { t } from "@/i18n/pt-BR";
import { asAppError } from "../api";

/** Runs a project save and reports it in a toast; a cancelled dialog says nothing. */
export async function saveWithToast(run: () => Promise<boolean>, done: string = t.launcher.projectSaved): Promise<void> {
  try {
    if (await run()) toast.success(done);
  } catch (err) {
    toast.error(t.launcher.projectSaveFailed, { description: asAppError(err).detail });
  }
}
