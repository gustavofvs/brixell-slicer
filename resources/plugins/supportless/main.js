// The engine does the work; this turns it on and the usual supports off.
brixell.register({
  printModes: {
    supportless: {
      settings: ({ pillars }) => ({
        brixell_supportless: true,
        brixell_supportless_pillars: pillars !== false,
        enable_support: false,
      }),
    },
  },
});
