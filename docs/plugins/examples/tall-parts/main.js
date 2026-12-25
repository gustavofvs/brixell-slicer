let say;

brixell.register({
  async start() {
    const words = JSON.parse(await brixell.asset.text("words.json"));
    say = words[brixell.language?.slice(0, 2)] ?? words.en;
  },

  // Runs each time someone slices. Nothing back means "go ahead".
  async beforeSlice({ process }) {
    const { action, ratio } = brixell.settings;
    const parts = await brixell.plate.parts();
    const tall = parts.filter(({ size: [width, depth, height] }) => height > ratio * Math.min(width, depth));
    // A brim the person already chose is left alone.
    const hasBrim = ["outer_only", "outer_and_inner"].includes(process.brim_type) && process.brim_width >= 5;
    if (tall.length === 0 || hasBrim) return;

    const names = tall.map((p) => p.name).join(", ");
    if (action === "stop") return { stop: say.stop.replace("{names}", names) };
    await brixell.notify(say.brim.replace("{names}", names));
    // Only for this slice: what the person saved does not change.
    return { settings: { brim_type: "outer_only", brim_width: 8 } };
  },
});
