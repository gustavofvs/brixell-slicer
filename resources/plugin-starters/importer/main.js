// Abre um tipo de arquivo novo. Troque "xyzmesh" em plugin.json pela terminação do seu arquivo.
// Este modelo lê um texto com um triângulo por linha: x y z  x y z  x y z, em mm.
brixell.register({
  importers: {
    points({ name, bytes }) {
      const positions = [];
      const triangles = [];
      for (const line of new TextDecoder().decode(bytes).split("\n")) {
        if (!line.trim()) continue;
        const numbers = line.trim().split(/\s+/).map(Number);
        if (numbers.length !== 9 || !numbers.every(Number.isFinite)) throw new Error("cada linha precisa de 9 números");
        const first = positions.length / 3;
        positions.push(...numbers);
        triangles.push(first, first + 1, first + 2);
      }
      if (triangles.length === 0) throw new Error("o arquivo está vazio");
      return { name, positions, triangles };
    },
  },
});
