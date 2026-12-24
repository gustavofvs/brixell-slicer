// Um jeito de imprimir: o app mostra a chave na barra lateral e chama `layer` em cada camada.
// Este modelo só deixa a parede de fora mais devagar. Troque a conta pela sua ideia.
brixell.register({
  printModes: {
    mode: {
      layer({ index, paths }, { settings }) {
        // A primeira camada fica como está, para grudar bem na mesa.
        if (index === 0) return;
        // `points` são as posições x, y em mm. `{ ...path }` mantém o resto da linha igual.
        return paths.map((path) => (path.feature === "outerWall" ? { ...path, speed: settings.speed } : path));
      },
    },
  },
});
