import { lazy, Suspense } from "react";
import { useAccounts } from "../../accounts/AccountsContext";
import { useSlicer } from "../../slicer/SlicerContext";

const LinkDialog = lazy(() => import("./LinkDialog").then((m) => ({ default: m.LinkDialog })));

/** The window that links a Bambu Lab, opened from the accounts, the panel, the lesson and the send window. */
export function LinkBambu() {
  const { linking, setLinking, setOpen } = useAccounts();
  const { dispatch } = useSlicer();
  if (!linking) return null;
  return (
    <Suspense fallback={null}>
      <LinkDialog
        onClose={() => setLinking(false)}
        onOpenPanel={() => {
          setLinking(false);
          setOpen(false);
          dispatch({ type: "setView", view: "printer" });
        }}
      />
    </Suspense>
  );
}
