import "@fontsource-variable/funnel-display";
import "@fontsource-variable/geist";
import "@fontsource-variable/inter";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startLocale } from "./i18n/language";
import { applyEffects } from "./lib/effects";
import { applyTheme } from "./lib/theme";
import "./styles.css";

applyTheme();
applyEffects();

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing from index.html");

const draw = () =>
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

// A language that fails to load must not keep the app closed: it opens in Portuguese, the one built in.
void startLocale()
  .catch((e: unknown) => console.error("language failed to load", e))
  .then(draw);
