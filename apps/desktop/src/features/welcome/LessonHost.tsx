import { lazy, Suspense } from "react";
import { useLessonPhase } from "./lesson";

const WelcomeStage = lazy(() => import("./WelcomeStage").then((m) => ({ default: m.WelcomeStage })));
const GuidedTour = lazy(() => import("./GuidedTour").then((m) => ({ default: m.GuidedTour })));

/** Brix's welcome lesson, when it is on: the opening first, then the walk through the app. */
export function LessonHost() {
  const phase = useLessonPhase();
  return (
    // The opening covers the app from the first frame, so nothing flashes behind it.
    <Suspense fallback={phase === "stage" ? <div className="hero fixed inset-0 z-[60]" /> : null}>
      {phase === "stage" && <WelcomeStage />}
      {phase === "tour" && <GuidedTour />}
    </Suspense>
  );
}
