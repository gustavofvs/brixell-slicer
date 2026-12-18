// Applies the saved theme before the first paint, so it never flashes.
// Same rule as src/lib/theme.ts. A file (not inline) so the CSP allows it.
(function () {
  let pref = null;
  try {
    pref = localStorage.getItem("brixell.theme");
  } catch {
    // Storage blocked: follow the system.
  }
  const dark = pref === "dark" || (pref !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  if (dark) document.documentElement.classList.add("dark");
})();
