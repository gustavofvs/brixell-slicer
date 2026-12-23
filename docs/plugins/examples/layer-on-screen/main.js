// Slicers mark each layer with a comment such as ";LAYER_CHANGE".
const MARK = /^;\s*(LAYER_CHANGE|CHANGE_LAYER|BEFORE_LAYER_CHANGE)\s*$/;

brixell.register({
  gcode(text) {
    const lines = text.split("\n");
    const mark = lines.map((l) => MARK.exec(l)?.[1]).find(Boolean);
    if (!mark) return;
    const starts = (l) => MARK.exec(l)?.[1] === mark;
    const total = lines.filter(starts).length;
    let layer = 0;
    return lines.map((l) => (starts(l) ? `${l}\nM117 Layer ${++layer}/${total}` : l)).join("\n");
  },
});
