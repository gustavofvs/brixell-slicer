// Muda o G-code depois de fatiar. O app confere o resultado antes de usar.
// Este modelo escreve uma mensagem na tela da impressora no começo da primeira camada.
brixell.register({
  gcode(text) {
    const at = text.search(/^;\s*(LAYER_CHANGE|CHANGE_LAYER|BEFORE_LAYER_CHANGE)\s*$/m);
    // Sem nada de volta, o G-code fica como estava.
    if (at < 0) return;
    return `${text.slice(0, at)}M117 ${brixell.settings.message}\n${text.slice(at)}`;
  },
});
