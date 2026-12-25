import { MotionConfig } from "motion/react";
import { Fragment, useCallback, useEffect, useState } from "react";
import { Splash } from "./components/brand/Splash";
import { PRODUCT } from "./config/product";
import { AccountsDialog } from "./features/accounts/AccountsDialog";
import { LinkBambu } from "./features/printer/bambu/LinkBambu";
import { AccountsProvider } from "./features/accounts/AccountsContext";
import { SlicerProvider } from "./features/slicer/SlicerContext";
import { AppShell } from "./features/slicer/ui/AppShell";
import { UpdatePrompt } from "./features/updates/UpdatePrompt";
import { useLocale } from "./i18n/language";
import { useLessonPhase } from "./features/welcome/lesson";

export function App() {
  useEffect(() => {
    document.title = PRODUCT.name;
  }, []);
  const { locale } = useLocale();
  const lesson = useLessonPhase();
  // The opening plays once per launch; tests skip it.
  const [opening, setOpening] = useState(import.meta.env.MODE !== "test");
  const done = useCallback(() => setOpening(false), []);

  return (
    <MotionConfig reducedMotion="user">
      <AccountsProvider>
        <SlicerProvider>
          {/* A new language draws the screens again; the plate and the open projects live in the providers above. */}
          <Fragment key={locale}>
            <AppShell />
            {opening ? (
              <Splash onDone={done} />
            ) : (
              <>
                {lesson === "closed" && <UpdatePrompt />}
                <AccountsDialog />
                <LinkBambu />
              </>
            )}
          </Fragment>
        </SlicerProvider>
      </AccountsProvider>
    </MotionConfig>
  );
}
