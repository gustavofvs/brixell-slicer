let say;
let last = null;
let copies = 1;

const money = (value) => value.toLocaleString(brixell.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

brixell.register({
  async start() {
    const words = JSON.parse(await brixell.asset.text("words.json"));
    say = words[brixell.language?.slice(0, 2)] ?? words.en;
  },

  // What it needs from a slice arrives here, so it asks for no permission.
  afterSlice(result) {
    last = result;
    return brixell.panel.update("price");
  },
  settingsChanged: () => brixell.panel.update("price"),

  panels: {
    price: {
      render() {
        if (!last) return [{ type: "text", tone: "muted", text: say.empty }];
        const { kilo, hour, margin } = brixell.settings;
        const grams = last.gramsPerFilament.reduce((a, b) => a + b, 0);
        const material = (grams / 1000) * kilo;
        const machine = (last.printSeconds / 3600) * hour;
        const price = (material + machine) * (1 + margin / 100) * copies;
        return [
          { type: "value", label: say.material, value: money(material) },
          { type: "value", label: say.machine, value: money(machine) },
          { type: "field", id: "copies", field: { type: "number", label: say.copies, min: 1, max: 999, step: 1 }, value: copies },
          { type: "separator" },
          { type: "value", label: say.charge, value: money(price) },
        ];
      },
      // The panel is drawn again after this.
      on({ id, value }) {
        if (id === "copies") copies = Math.max(1, Math.round(value));
      },
    },
  },
});
