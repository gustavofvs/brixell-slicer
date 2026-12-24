import type { Lang } from "./site";

type Text = Record<Lang, string>;
export interface Plan {
  id: string;
  /** Works already in a branch of its own, and still has to join the others. */
  ready: boolean;
  title: Text;
  text: Text;
}

/** What version 0.5 brings. Take a line out when it ships: the release notes tell the rest. */
export const NEXT = "0.5";
export const PLANS: Plan[] = [
  {
    id: "settings",
    ready: true,
    title: { pt: "O Brix decide todos os ajustes", en: "Brix decides every setting" },
    text: {
      pt: "São mais de 250 em cada impressão, da temperatura ao suporte. Ele escolhe pela peça e pelo que você pediu, e diz o porquê de cada um em uma frase.",
      en: "There are more than 250 in each print, from temperature to supports. He chooses by the part and by what you asked for, and gives the reason for each in one sentence.",
    },
  },
  {
    id: "tower",
    ready: true,
    title: { pt: "Um Brix no lugar da torre", en: "A Brix instead of the tower" },
    text: {
      pt: "Trocar de cor pede um pouco de plástico para limpar o bico. Em vez de uma torre que vai para o lixo, a impressora faz um Brix oco. Ou esconde esse plástico dentro da peça.",
      en: "Changing color takes some plastic to clean the nozzle. Instead of a tower that goes in the bin, the printer makes a hollow Brix. Or it hides that plastic inside the part.",
    },
  },
  {
    id: "axes",
    ready: true,
    title: { pt: "Veja o bico antes de mover", en: "See the nozzle before you move it" },
    text: {
      pt: "Na tela de mover os eixos, a mesa aparece vista de cima, com o bico e o ponto onde ele vai parar.",
      en: "The screen that moves the axes shows the plate from above, with the nozzle and the spot where it will stop.",
    },
  },
  {
    id: "languages",
    ready: false,
    title: { pt: "Mais idiomas", en: "More languages" },
    text: { pt: "Hoje o programa fala só português.", en: "Today the app speaks only Portuguese." },
  },
  {
    id: "installer",
    ready: false,
    title: { pt: "Um instalador de verdade", en: "A proper installer" },
    text: {
      pt: "Rápido, com a cara do Brixell e poucas escolhas, no Mac, no Windows e no Linux.",
      en: "Quick, dressed like Brixell and with few choices, on Mac, Windows and Linux.",
    },
  },
  {
    id: "creators",
    ready: false,
    title: { pt: "Perfil de quem cria", en: "A profile for creators" },
    text: {
      pt: "Uma página com os plugins e ajustes de cada pessoa e quantas impressões já usaram o trabalho dela. Quando uma impressão ficar boa, dá para publicar o ajuste com um clique.",
      en: "A page with each person's plugins and settings, and how many prints have used their work. When a print comes out well, you can publish its settings with one click.",
    },
  },
];
