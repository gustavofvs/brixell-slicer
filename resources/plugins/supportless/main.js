// The engine does the work; this turns it on and the supports off.
brixell.register({
  printModes: {
    supportless: {
      settings: () => ({ brixell_supportless: true, enable_support: false }),
    },
  },
});
