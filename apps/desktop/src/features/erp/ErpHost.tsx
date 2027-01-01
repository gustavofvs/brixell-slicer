import { lazy, Suspense, useEffect } from "react";
import { followErp, isOver, useErp } from "./api";

const ErpWorker = lazy(() => import("./ErpWorker").then((m) => ({ default: m.ErpWorker })));

/** Costs nothing until someone connects an ERP. */
export function ErpHost() {
  useEffect(followErp, []);
  const { view, jobs } = useErp();
  if (!view || (!view.on && jobs.every((j) => isOver(j.state)))) return null;
  return (
    <Suspense fallback={null}>
      <ErpWorker />
    </Suspense>
  );
}
