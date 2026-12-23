import { MotionConfig } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import { Splash } from "./components/brand/Splash";
import { PRODUCT } from "./config/product";
import { AccountsDialog } from "./features/accounts/AccountsDialog";
import { AccountsProvider } from "./features/accounts/AccountsContext";
import { SlicerProvider } from "./features/slicer/SlicerContext";
import { AppShell } from "./features/slicer/ui/AppShell";
import { UpdatePrompt } from "./features/updates/UpdatePrompt";
import { useLessonPhase } from "./features/welcome/lesson";

export function App() {
  useEffect(() => {
    document.title = PRODUCT.name;
  }, []);
  const lesson = useLessonPhase();
  // The opening plays once per launch; tests skip it.
  const [opening, setOpening] = useState(import.meta.env.MODE !== "test");
  const done = useCallback(() => setOpening(false), []);

  return (
    <MotionConfig reducedMotion="user">
      <AccountsProvider>
        <SlicerProvider>
          <AppShell />
          {opening ? (
            <Splash onDone={done} />
          ) : (
            <>
              {lesson === "closed" && <UpdatePrompt />}
              <AccountsDialog />
            </>
          )}
        </SlicerProvider>
      </AccountsProvider>
    </MotionConfig>
  );
}
