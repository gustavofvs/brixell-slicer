let say;

brixell.register({
  async start() {
    const words = JSON.parse(await brixell.asset.text("words.json"));
    say = words[brixell.language?.slice(0, 2)] ?? words.en;
  },

  importers: {
    off({ name, bytes }) {
      const words = new TextDecoder()
        .decode(bytes)
        .replace(/#.*$/gm, "")
        .split(/\s+/)
        .filter(Boolean);
      if (words.shift() !== "OFF") throw new Error(say.notOff);
      let at = 0;
      const next = () => {
        const n = Number(words[at++]);
        if (!Number.isFinite(n)) throw new Error(say.broken);
        return n;
      };
      const [points, faces] = [next(), next()];
      next(); // The number of edges says nothing new.

      const positions = [];
      for (let i = 0; i < 3 * points; i++) positions.push(next());
      const triangles = [];
      for (let f = 0; f < faces; f++) {
        const corners = Array.from({ length: next() }, next);
        if (corners.some((c) => c < 0 || c >= points)) throw new Error(say.badPoint);
        // A face with more corners is a fan of triangles.
        for (let i = 2; i < corners.length; i++) triangles.push(corners[0], corners[i - 1], corners[i]);
      }
      return { name, positions, triangles };
    },
  },
});
