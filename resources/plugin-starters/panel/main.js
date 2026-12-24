// Um painel: uma janela sobre a mesa, com números e botões.
// Este modelo mostra o tempo e o peso da placa. Troque as linhas pela sua ideia.
let last = null;

brixell.register({
  // Chega depois de cada fatiamento e não pede nenhuma permissão.
  afterSlice(result) {
    last = result;
    return brixell.panel.update("panel");
  },
  panels: {
    panel: {
      render() {
        if (!last) return [{ type: "text", tone: "muted", text: "Fatie a placa para ver os números." }];
        const grams = last.gramsPerFilament.reduce((a, b) => a + b, 0);
        return [
          { type: "value", label: "Tempo", value: `${Math.round(last.printSeconds / 60)} min` },
          { type: "value", label: "Plástico", value: `${grams.toFixed(1)} g` },
        ];
      },
    },
  },
});
