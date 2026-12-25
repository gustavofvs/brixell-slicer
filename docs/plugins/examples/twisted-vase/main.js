let say;

const AROUND = 180; // Points in each ring.
const STEP = 1; // Height between rings, mm.

/** A solid vase: one ring of points on top of the other. The single wall comes from the print settings. */
function vase({ height, width, ripples, depth, twist }) {
  const positions = [];
  const triangles = [];
  const rings = Math.max(2, Math.round(height / STEP));
  for (let r = 0; r <= rings; r++) {
    const up = r / rings;
    // Narrow at the bottom, wide in the middle, open at the top.
    const belly = 0.75 + 0.25 * Math.sin(Math.PI * (0.15 + 0.75 * up));
    const turn = (up * twist * Math.PI) / 180;
    for (let i = 0; i < AROUND; i++) {
      const angle = (2 * Math.PI * i) / AROUND;
      const radius = belly * (width / 2 - depth / 2 + (depth / 2) * Math.cos(ripples * angle));
      positions.push(radius * Math.cos(angle + turn), radius * Math.sin(angle + turn), up * height);
    }
  }
  // Corners go counter-clockwise seen from outside.
  for (let r = 0; r < rings; r++) {
    for (let i = 0; i < AROUND; i++) {
      const [a, b] = [r * AROUND + i, r * AROUND + ((i + 1) % AROUND)];
      triangles.push(a, b, b + AROUND, a, b + AROUND, a + AROUND);
    }
  }
  const [bottom, top] = [positions.length / 3, positions.length / 3 + 1];
  positions.push(0, 0, 0, 0, 0, height);
  for (let i = 0; i < AROUND; i++) {
    const next = (i + 1) % AROUND;
    triangles.push(bottom, next, i, top, rings * AROUND + i, rings * AROUND + next);
  }
  return { positions, triangles };
}

brixell.register({
  async start() {
    const words = JSON.parse(await brixell.asset.text("words.json"));
    say = words[brixell.language?.slice(0, 2)] ?? words.en;
  },

  commands: {
    async "new-vase"() {
      const last = (await brixell.storage.get("last")) ?? {};
      const number = (key, label, fallback, min, max, unit) => ({ key, type: "number", label, unit, min, max, default: last[key] ?? fallback });
      const shape = await brixell.ask({
        title: say.title,
        button: say.create,
        fields: [
          number("height", say.height, 120, 20, 400, "mm"),
          number("width", say.width, 80, 20, 300, "mm"),
          number("ripples", say.ripples, 8, 0, 24),
          number("depth", say.depth, 5, 0, 20, "mm"),
          number("twist", say.twist, 90, -360, 360, "°"),
          { key: "single", type: "toggle", label: say.single, help: say.singleHelp, default: last.single ?? true },
        ],
      });
      // The person closed the window.
      if (!shape) return;
      await brixell.storage.set("last", shape);

      // Half a ripple would not meet itself after the turn.
      shape.ripples = Math.round(shape.ripples);
      await brixell.plate.add(vase(shape), { name: say.name });
      await brixell.plate.arrange();
      if (shape.single) {
        await brixell.process.set({ spiral_mode: true, bottom_shell_layers: 4, outer_wall_speed: 60 });
        await brixell.notify(say.done, "success");
      }
    },
  },
});
