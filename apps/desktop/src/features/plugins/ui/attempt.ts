import { toast } from "sonner";
import { asAppError } from "../../slicer/api";
import { errorMessage, SELF_EXPLAINING } from "../../slicer/errors";

/** Does it and says what went wrong, if anything. True when it worked. */
export async function attempt(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (e) {
    const error = asAppError(e);
    toast.error(errorMessage(error), error.detail && !SELF_EXPLAINING.has(error.code) ? { description: error.detail.slice(0, 300) } : undefined);
    return false;
  }
}
