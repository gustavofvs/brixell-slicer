/** Collects solid blocks into one shape: `positions` in mm, three `triangles` corners per face. */
function shape() {
  const positions = [];
  const triangles = [];
  return {
    positions,
    triangles,
    /** Walls and floor of a tray: outside size `w × d × h`, thickness `t`. */
    tray(w, d, h, t) {
      const first = positions.length / 3;
      const ring = (x0, y0, x1, y1, z) => positions.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
      ring(0, 0, w, d, 0); // 0-3: outside, bottom
      ring(0, 0, w, d, h); // 4-7: outside, top
      ring(t, t, w - t, d - t, h); // 8-11: inside, top
      ring(t, t, w - t, d - t, t); // 12-15: inside, floor
      // Corners go counter-clockwise seen from outside.
      const face = (a, b, c, e) => triangles.push(first + a, first + b, first + c, first + a, first + c, first + e);
      face(0, 3, 2, 1);
      face(12, 13, 14, 15);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        face(i, j, 4 + j, 4 + i);
        face(4 + i, 4 + j, 8 + j, 8 + i);
        face(8 + i, 8 + j, 12 + j, 12 + i);
      }
    },
  };
}

let say;

brixell.register({
  async start() {
    const words = JSON.parse(await brixell.asset.text("words.json"));
    say = words[brixell.language?.slice(0, 2)] ?? words.en;
  },

  commands: {
    async "new-box"() {
      const last = (await brixell.storage.get("last")) ?? {};
      const number = (key, label, fallback, min, max) => ({ key, type: "number", label, unit: "mm", min, max, default: last[key] ?? fallback });
      const size = await brixell.ask({
        title: say.title,
        button: say.create,
        fields: [
          number("width", say.width, 60, 5, 500),
          number("depth", say.depth, 40, 5, 500),
          number("height", say.height, 25, 3, 500),
          number("wall", say.wall, 1.6, 0.4, 10),
          number("gap", say.gap, 0.25, 0, 2),
        ],
      });
      // The person closed the window.
      if (!size) return;
      await brixell.storage.set("last", size);

      const { width, depth, height, wall, gap } = size;
      const outside = 2 * wall;
      const box = shape();
      box.tray(width + outside, depth + outside, height + wall, wall);
      const lid = shape();
      const over = outside + 2 * (gap + wall);
      lid.tray(width + over, depth + over, Math.min(height, 8) + wall, wall);

      await brixell.plate.add(box, { name: say.box });
      await brixell.plate.add(lid, { name: say.lid });
      await brixell.plate.arrange();
      await brixell.notify(say.done, "success");
    },
  },
});
