import { Cubes } from "@/components/Cubes";
import { Film } from "@/components/Film";
import { Top } from "@/components/Top";
import { say } from "@/lib/format";
import { SITE_URL, type Lang } from "@/lib/site";

export function Videos({ lang }: { lang: Lang }) {
  const t = say(lang);
  const films = [
    { name: "welcome", title: t("A primeira vez", "The first time"), text: t("O Brix se apresenta, pergunta seu nome, ajuda a escolher a impressora e ensina o programa enquanto você faz um chaveiro. Dá para pular.", "Brix introduces himself, asks your name, helps you choose your printer and teaches the app while you make a key tag. You can skip it.") },
    { name: "questions", title: t("Duas perguntas e três resultados", "Two questions, three results"), text: t("Para que serve e se é para ser rápido ou bonito. Cada desenho é feito com as linhas que a impressora vai seguir, com tempo e custo embaixo.", "What it is for, and whether it should be quick or pretty. Each picture is drawn with the lines the printer will follow, with the time and cost below.") },
    { name: "app", title: t("Fatiar e olhar por dentro", "Slicing and looking inside"), text: t("Três ovos de dragão cheios de detalhe e um barco. O Brix solta o fio enquanto o motor trabalha, e a barra da direita percorre as camadas.", "Three detailed dragon eggs and a boat. Brix lets out his thread while the engine works, and the bar on the right goes through the layers.") },
    { name: "paint", title: t("Pintar em várias cores", "Painting in several colors"), text: t("A área embaixo do mouse acende, e um clique pinta tudo.", "The area under the mouse lights up, and one click paints it all.") },
    { name: "plugins", title: t("Ligar um plugin", "Turning on a plugin"), text: t("O vaso liso ganha ondas na parede sem mudar o modelo.", "A plain vase gets waves on its wall, and the model stays the same.") },
  ];
  const data = films.map((f) => ({
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: f.title,
    description: f.text,
    thumbnailUrl: `${SITE_URL}/media/${f.name}.webp`,
    contentUrl: `${SITE_URL}/media/${f.name}.mp4`,
    uploadDate: "2026-12-23T12:00:00-03:00",
    inLanguage: "pt-BR",
  }));
  return (
    <>
      <Top lang={lang} title={t("Veja funcionando", "See it work")} greet="dance">
        <p className="lead">
          {t("Gravado no próprio Brixell. Só a espera mais longa foi acelerada. Não tem som.", "Recorded in Brixell itself. Only the longest wait was sped up. There is no sound, and the app is in Portuguese.")}
        </p>
      </Top>
      <div className="wrap body stack">
        {films.map((f) => (
          <section key={f.name} id={f.name}>
            <Film lang={lang} name={f.name} className="window" label={f.title} />
            <div className="video-text">
              <h2>{f.title}</h2>
              <p>{f.text}</p>
            </div>
            {f.name === "paint" && <Cubes lang={lang} />}
          </section>
        ))}
        <section id="macro">
          <Film lang={lang} name="macro" width={1152} height={648} className="window" label={t("O bico imprime uma camada, bem de perto", "The nozzle prints a layer, up close")} />
          <div className="video-text">
            <h2>{t("Uma camada, bem de perto", "One layer, up close")}</h2>
            <p>{t("Esta cena é 3D, feita no Blender. Cada fio de plástico está onde o arquivo do Brixell manda pôr.", "This scene is 3D, made in Blender. Every strand of plastic is where Brixell's file puts it.")}</p>
          </div>
        </section>
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />
    </>
  );
}
