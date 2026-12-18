import { toast } from "sonner";
import { t } from "@/i18n/pt-BR";
import { asAppError } from "../api";
import type { PlateObject } from "../state";

/** Splits a part into its loose pieces and says how it went. */
export async function splitWithToast(object: PlateObject, split: (id: number) => Promise<number>): Promise<void> {
  try {
    const n = await split(object.id);
    if (n > 1) toast.success(t.split.done(object.name, n));
  } catch (err) {
    const e = asAppError(err);
    if (e.code === "splitOnePiece") toast(t.split.onePiece);
    else toast.error(t.split.failed, { description: e.detail });
  }
}
