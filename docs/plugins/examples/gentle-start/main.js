brixell.register({
  printModes: {
    gentle: {
      layer({ index, paths }, { settings }) {
        // Nothing back means the layer stays as it was.
        if (index >= settings.layers) return;
        // A line that is already slower keeps its speed.
        return paths.map((p) => ({ ...p, speed: Math.min(p.speed ?? Infinity, settings.speed) }));
      },
    },
  },
});
