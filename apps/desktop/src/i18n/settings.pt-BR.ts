/**
 * Explanation of every print setting, in plain Portuguese.
 * Keys are the setting ids from `crates/core/src/settings.rs` (a Rust test
 * fails if one is missing here).
 *
 * - `label`: short name on the control.
 * - `what`: what the setting does, one sentence.
 * - `when`: when it is worth changing.
 * - `effect`: what you gain and lose (time, material, strength, looks).
 * - `options`: labels for each choice, when the setting is a list.
 */
export interface SettingText {
  label: string;
  what: string;
  when: string;
  effect: string;
  options?: Record<string, string>;
}

export const groupLabels = {
  quality: "Qualidade",
  strength: "Resistência",
  speed: "Velocidade",
  support: "Suporte",
  adhesion: "Aderência na mesa",
  multiColor: "Várias cores (ACE)",
  special: "Modos especiais",
} as const;

export const settingTexts: Record<string, SettingText> = {
  layer_height: {
    label: "Altura da camada",
    what: "A espessura de cada camada impressa.",
    when: "Abaixe para peças com detalhes finos ou curvas suaves; suba para peças grandes e simples.",
    effect: "Camada mais fina deixa a peça mais lisa, mas cada 0,04 mm a menos pode aumentar o tempo em 20% ou mais.",
  },
  initial_layer_print_height: {
    label: "Altura da primeira camada",
    what: "A espessura da camada que encosta na mesa.",
    when: "Suba um pouco se a primeira camada não gruda ou a mesa não está bem nivelada.",
    effect: "Primeira camada mais grossa gruda melhor e perdoa desnível; fica um pouco menos detalhada embaixo.",
  },
  seam_position: {
    label: "Posição da costura",
    what: "Onde cada volta da parede começa e termina, deixando uma pequena marca vertical.",
    when: "Mude quando a marca aparece num lugar que incomoda na peça.",
    effect: "Só muda a aparência; o tempo e o material ficam iguais.",
    options: {
      aligned: "Alinhada (uma linha só)",
      nearest: "Mais próxima (mais rápida)",
      back: "Atrás da peça",
      random: "Espalhada",
    },
  },
  ironing_type: {
    label: "Alisamento do topo",
    what: "Passa o bico quente de novo sobre o topo, quase sem plástico, para deixar a superfície lisa.",
    when: "Use em peças com topo reto e visível, como placas, letreiros e tampas.",
    effect: "Topo bem mais liso; aumenta o tempo da peça.",
    options: {
      "no ironing": "Desligado",
      top: "Todos os topos",
      topmost: "Só o topo mais alto",
      solid: "Todas as camadas sólidas",
    },
  },
  wall_loops: {
    label: "Paredes",
    what: "Quantas voltas de contorno formam a casca da peça.",
    when: "Suba para peças que vão levar esforço, parafuso ou lixa; 2 basta para decoração.",
    effect: "Cada parede a mais deixa a peça bem mais forte e usa mais material e tempo.",
  },
  sparse_infill_density: {
    label: "Preenchimento",
    what: "Quanto do interior da peça é preenchido por dentro.",
    when: "15% serve para quase tudo; 30% ou mais para peças que vão levar carga.",
    effect: "Mais preenchimento dá mais resistência e peso, gasta mais material e tempo. Paredes costumam valer mais do que preenchimento.",
  },
  sparse_infill_pattern: {
    label: "Desenho do preenchimento",
    what: "O formato da estrutura de dentro da peça.",
    when: "Troque quando a peça precisa de força em várias direções ou quando quer economizar.",
    effect: "Muda resistência, tempo e vibração da impressora.",
    options: {
      grid: "Grade (rápido, bom para tudo)",
      gyroid: "Giroide (forte em todas as direções)",
      cubic: "Cúbico (forte e rápido)",
      adaptivecubic: "Cúbico adaptativo (economiza no meio)",
      lightning: "Relâmpago (só segura o topo, mais econômico)",
      honeycomb: "Colmeia (muito forte, mais lento)",
      "3dhoneycomb": "Colmeia 3D",
      triangles: "Triângulos",
      line: "Linhas (o mais rápido, fraco)",
      crosshatch: "Cruzado",
    },
  },
  top_shell_layers: {
    label: "Camadas sólidas no topo",
    what: "Quantas camadas cheias fecham a parte de cima.",
    when: "Suba se o topo mostra furinhos ou marcas do preenchimento por baixo.",
    effect: "Mais camadas deixam o topo mais bonito e firme, com um pouco mais de tempo.",
  },
  bottom_shell_layers: {
    label: "Camadas sólidas no fundo",
    what: "Quantas camadas cheias formam a base.",
    when: "Suba para peças que precisam de base firme ou estanque.",
    effect: "Mais camadas deixam a base mais forte, com pouco tempo a mais.",
  },
  outer_wall_speed: {
    label: "Velocidade da parede externa",
    what: "A velocidade da volta que fica à mostra.",
    when: "Abaixe se a superfície sai com ondas ou marcas.",
    effect: "Mais devagar fica mais bonito; mais rápido termina antes.",
  },
  inner_wall_speed: {
    label: "Velocidade das paredes internas",
    what: "A velocidade das voltas escondidas por dentro da parede externa.",
    when: "Raramente precisa mudar.",
    effect: "Afeta o tempo, quase nada a aparência.",
  },
  sparse_infill_speed: {
    label: "Velocidade do preenchimento",
    what: "A velocidade da estrutura de dentro.",
    when: "Abaixe se o filamento não acompanha (falhas por dentro) ou a impressora treme muito.",
    effect: "Grande parte do tempo da peça está aqui.",
  },
  initial_layer_speed: {
    label: "Velocidade da primeira camada",
    what: "A velocidade da camada que encosta na mesa.",
    when: "Abaixe se a primeira camada não gruda.",
    effect: "Mais devagar gruda melhor; custa poucos minutos.",
  },
  travel_speed: {
    label: "Velocidade de deslocamento",
    what: "A velocidade quando o bico só se move, sem imprimir.",
    when: "Raramente precisa mudar.",
    effect: "Mais rápido diminui fios e tempo; depende do limite da impressora.",
  },
  enable_support: {
    label: "Suporte",
    what: "Cria estruturas temporárias embaixo das partes que ficariam no ar.",
    when: "Ligue quando a peça tem partes salientes, pontes longas ou ângulos muito deitados.",
    effect: "Evita que a peça caia ou deforme; gasta material e precisa ser retirado depois.",
  },
  support_type: {
    label: "Tipo de suporte",
    what: "O formato do suporte.",
    when: "Árvore para peças orgânicas e bonecos; normal para peças com faces retas embaixo.",
    effect: "Árvore gasta menos e sai mais fácil; normal segura melhor áreas grandes e planas.",
    options: {
      "tree(auto)": "Árvore (sai fácil, econômico)",
      "normal(auto)": "Normal (firme em áreas planas)",
    },
  },
  support_threshold_angle: {
    label: "Ângulo para criar suporte",
    what: "A partir de que inclinação uma parte recebe suporte (0° é na vertical, 90° deitado).",
    when: "Suba para usar menos suporte se a sua impressora imprime bem partes inclinadas.",
    effect: "Ângulo maior usa menos suporte, com risco de partes caídas.",
  },
  support_on_build_plate_only: {
    label: "Suporte só a partir da mesa",
    what: "Não deixa o suporte nascer em cima da própria peça.",
    when: "Ligue quando a marca do suporte na peça incomoda.",
    effect: "Peça mais limpa; algumas partes podem ficar sem suporte.",
  },
  brim_type: {
    label: "Aba (brim)",
    what: "Uma aba fina em volta da base para a peça grudar melhor na mesa.",
    when: "Use em peças altas, finas ou com base pequena, e em materiais que entortam (ABS, ASA).",
    effect: "Peça mais presa à mesa; a aba é retirada depois.",
    options: {
      auto_brim: "Automática (só quando precisa)",
      no_brim: "Sem aba",
      outer_only: "Só por fora",
      brim_ears: "Orelhas nos cantos",
    },
  },
  brim_width: {
    label: "Largura da aba",
    what: "Quanto a aba avança em volta da peça.",
    when: "Suba para peças que descolam nas pontas.",
    effect: "Aba maior segura mais e gasta um pouco mais de material.",
  },
  skirt_loops: {
    label: "Contorno de limpeza",
    what: "Voltas impressas em volta da peça, sem encostar, para o bico começar limpo.",
    when: "Use se o começo da impressão sai falhado.",
    effect: "Gasta pouquíssimo material e tempo.",
  },
  enable_prime_tower: {
    label: "Torre de limpeza",
    what: "Uma torre ao lado da peça onde o bico descarta a cor anterior a cada troca do ACE.",
    when: "Mantenha ligada em peças com várias cores, para as cores não se misturarem.",
    effect: "Cores limpas; gasta material a cada troca.",
  },
  prime_tower_width: {
    label: "Largura da torre de limpeza",
    what: "O tamanho da torre de limpeza.",
    when: "Diminua se falta espaço na mesa.",
    effect: "Torre menor ocupa menos espaço e pode ficar menos estável.",
  },
  flush_into_infill: {
    label: "Limpar cor dentro do preenchimento",
    what: "Usa a sobra da troca de cor para fazer o preenchimento, que ninguém vê.",
    when: "Ligue para economizar filamento em peças multicor com preenchimento.",
    effect: "Menos desperdício; só funciona quando há preenchimento suficiente.",
  },
  spiral_mode: {
    label: "Modo vaso",
    what: "Imprime a parede numa espiral contínua, sem topo e sem preenchimento.",
    when: "Use para vasos, copos decorativos e luminárias de uma parede só.",
    effect: "Muito rápido e sem costura; a peça fica oca e frágil.",
  },
  fuzzy_skin: {
    label: "Textura áspera",
    what: "Faz o bico tremer de leve na parede externa, criando uma textura fosca.",
    when: "Use para esconder as linhas de camada ou dar pegada.",
    effect: "Visual texturizado; aumenta um pouco o tempo.",
    options: {
      none: "Desligada",
      external: "Só nas paredes de fora",
      all: "Em todas as paredes",
    },
  },
};

export const strengthLabels = {
  light: { label: "Leve", detail: "Decoração e peças que não levam esforço." },
  standard: { label: "Normal", detail: "Serve para quase tudo." },
  strong: { label: "Forte", detail: "Peças que levam esforço, encaixes e suportes." },
  maximum: { label: "Máxima", detail: "Peças mecânicas e que vão aguentar peso." },
} as const;
