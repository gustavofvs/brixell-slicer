import "@fontsource-variable/funnel-display";
import "@fontsource-variable/geist";
import "@fontsource-variable/inter";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyEffects } from "./lib/effects";
import { applyTheme } from "./lib/theme";
import "./styles.css";

applyTheme();
applyEffects();

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing from index.html");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
