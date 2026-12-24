// Um comando: aparece na busca do app e na página do plugin.
// Este modelo pergunta o tamanho e põe uma caixa maciça na mesa. Troque a forma pela sua ideia.

/** Uma caixa de `w × d × h` mm. Três cantos por triângulo, em sentido anti-horário visto de fora. */
function box(w, d, h) {
  const positions = [0, 0, 0, w, 0, 0, w, d, 0, 0, d, 0, 0, 0, h, w, 0, h, w, d, h, 0, d, h];
  const faces = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  return { positions, triangles: faces.flatMap(([a, b, c, e]) => [a, b, c, a, c, e]) };
}

brixell.register({
  commands: {
    async run() {
      const size = await brixell.ask({
        title: "Tamanho da peça",
        button: "Criar",
        fields: [
          { key: "width", type: "number", label: "Largura", unit: "mm", min: 1, max: 300, default: 30 },
          { key: "depth", type: "number", label: "Profundidade", unit: "mm", min: 1, max: 300, default: 30 },
          { key: "height", type: "number", label: "Altura", unit: "mm", min: 1, max: 300, default: 10 },
        ],
      });
      // A pessoa fechou a janela.
      if (!size) return;
      await brixell.plate.add(box(size.width, size.depth, size.height), { name: "Caixa" });
      await brixell.notify("A peça está na mesa", "success");
    },
  },
});
