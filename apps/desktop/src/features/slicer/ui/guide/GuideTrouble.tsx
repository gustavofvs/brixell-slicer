import { Button } from "@/components/ui/button";
import { InlineLoader } from "@/components/ui/LoadingIndicator";
import { t } from "@/i18n/pt-BR";
import { errorMessage } from "../../errors";
import { useSlicer } from "../../SlicerContext";
import type { AppError } from "../../types";
import type { Runs } from "./useGuideRuns";

/** Why there is nothing to choose from, and what to do about it. */
export function GuideTrouble({ plan, error, again }: Pick<Runs, "plan" | "again"> & { error: AppError | null }) {
  const { actions } = useSlicer();
  const large = !error;
  const shrink = () => {
    for (const id of plan?.misfits ?? []) actions.scaleObjectToFit(id);
    again();
  };
  return (
    <div role="alert" className="flex flex-col items-start gap-3 pr-8">
      <div>
        <p className="font-semibold">{large ? t.guide.nothingFits : t.guide.error}</p>
        <p className="mt-0.5 max-w-[60ch] text-sm text-pretty text-muted-foreground">{large ? t.guide.nothingFitsBody : errorMessage(error)}</p>
      </div>
      <Button onClick={large ? shrink : again}>{large ? t.guide.shrink : t.guide.retry}</Button>
    </div>
  );
}

export function Looking() {
  const { state } = useSlicer();
  return <InlineLoader size="md" label={state.objects.length > 1 ? t.guide.lookingMany : t.guide.looking} />;
}
