let last = null;
let copies = 1;

brixell.register({
  // What it needs from a slice arrives here, so it asks for no permission.
  afterSlice(result) {
    last = result;
    return brixell.panel.update("price");
  },
  settingsChanged: () => brixell.panel.update("price"),

  panels: {
    price: {
      render() {
        if (!last) return [{ type: "text", tone: "muted", text: "Slice the plate to see its price." }];
        const { kilo, hour, margin } = brixell.settings;
        const grams = last.gramsPerFilament.reduce((a, b) => a + b, 0);
        const material = (grams / 1000) * kilo;
        const machine = (last.printSeconds / 3600) * hour;
        const price = (material + machine) * (1 + margin / 100) * copies;
        return [
          { type: "value", label: "Material", value: material.toFixed(2) },
          { type: "value", label: "Machine", value: machine.toFixed(2) },
          { type: "field", id: "copies", field: { type: "number", label: "Copies", min: 1, max: 999, step: 1 }, value: copies },
          { type: "separator" },
          { type: "value", label: "Charge", value: price.toFixed(2) },
        ];
      },
      // The panel is drawn again after this.
      on({ id, value }) {
        if (id === "copies") copies = Math.max(1, Math.round(value));
      },
    },
  },
});
