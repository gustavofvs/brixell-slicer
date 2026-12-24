import Link from "next/link";
import print from "@/content/brix.print.json";
import printers from "@/generated/printers.json";
import { BrixPlace } from "@/components/brix/Traveler";
import { Strand } from "@/components/brix/Strand";
import { DownloadButton } from "@/components/Download";
import { Film, Shot } from "@/components/Film";
import { OsLogo } from "@/components/OsLogo";

import { Story } from "@/components/print/Story";
import { TryIt } from "@/components/print/TryIt";
import { Spools } from "@/components/Spools";
import { say } from "@/lib/format";
import { latestRelease } from "@/lib/release";
import { photo, ROUTES, type Lang } from "@/lib/site";
import { Knobs } from "@/components/Knobs";
import { Stage, type Scene } from "@/components/Stage";
import { NEXT } from "@/lib/plans";

export async function Home({ lang }: { lang: Lang }) {
  const t = say(lang);
  const release = await latestRelease();
  const systems = (
    <p className="systems">
      <OsLogo system="mac" /> <OsLogo system="windows" /> <OsLogo system="linux" />
      <span>{t("Mac, Windows e Linux", "Mac, Windows and Linux")}</span>
    </p>
  );
  // A few of each maker; the page of printers has them all.
  const shown = ["Bambu Lab", "Anycubic"].flatMap((v) => printers.filter((p) => p.vendor === v).slice(0, 9)).sort((a, b) => b.model.localeCompare(a.model));
  const film = (name: string, label: string) => <Film lang={lang} name={name} className="window" label={label} />;
  const scenes: Scene[] = [
    {
      id: "questions",
      label: t("Perguntar", "Ask"),
      text: t(
        "O Brix pergunta para que serve a peça e se você quer rápido ou bonito. Depois mostra três resultados, com desenho, tempo e custo.",
        "Brix asks what the part is for, and whether you want it quick or pretty. Then he shows three results, with a picture, the time and the cost.",
      ),
      view: film("questions", t("O Brix faz duas perguntas e mostra três resultados", "Brix asks two questions and shows three results")),
    },
    {
      id: "app",
      label: t("Ver por dentro", "Look inside"),
      text: t("Três ovos de dragão e um barco, fatiados e percorridos camada por camada.", "Three dragon eggs and a boat, sliced and looked through layer by layer."),
      view: film("app", t("Abrir peças, fatiar e percorrer as camadas no Brixell", "Opening parts, slicing and going through the layers in Brixell")),
    },
    {
      id: "paint",
      label: t("Pintar", "Paint"),
      text: t("A área embaixo do mouse acende, e um clique pinta tudo. Sem trocador de cores, a impressão para e o Brixell diz qual rolo colocar.", "The area under the mouse lights up, and one click paints it all. With no color changer, the print stops and Brixell says which spool to put in."),
      view: film("paint", t("Pintar um barco com quatro cores no Brixell", "Painting a boat in four colors in Brixell")),
    },
    {
      id: "plugins",
      label: "Plugins",
      text: (
        <>
          {t("Ligue um plugin e o vaso liso ganha ondas, sem mudar o modelo. Qualquer pessoa pode criar o seu. ", "Turn on a plugin and a plain vase gets waves, with no change to the model. Anyone can make one. ")}
          <Link href="/en/docs/build-a-plugin">{t("Criar um plugin (em inglês)", "Build a plugin")}</Link>
        </>
      ),
      view: film("plugins", t("Ligar um plugin e ver o resultado nas camadas", "Turning on a plugin and seeing it in the layers")),
    },
    {
      id: "panel",
      label: t("Acompanhar", "Follow"),
      text: t(
        "Na Kobra 4, o painel mostra a câmera, as temperaturas e quanto falta. Nas Bambu Lab ainda não há painel ao vivo. A tela é de uma impressão de exemplo.",
        "On the Kobra 4, the panel shows the camera, the temperatures and the time left. Bambu Lab printers have no live panel yet. This screen is from a sample print.",
      ),
      view: <Shot name="panel" width={1920} height={1170} className="window" alt={t("Painel da impressora no Brixell durante uma impressão de exemplo", "The printer panel in Brixell during a sample print")} />,
    },
  ];
  return (
    <>
      <section className="hero ground">
        <Strand />
        <div className="wrap hero-in">
          <h1>
            <span>
              <b>{t("Você traz a peça.", "You bring the part.")}</b>
            </span>{" "}
            <span>
              <b>{t("O Brix imprime.", "Brix prints it.")}</b>
            </span>
          </h1>
          <BrixPlace className="hero-brix" greet="wave" label={t("Brix, o robô do Brixell, acena", "Brix, Brixell's robot, waves")} />
          <div className="hero-act">
            <p>
              {t(
                "O Brixell é um fatiador 3D grátis: o programa que fica entre o modelo e a sua impressora. Você responde duas perguntas, ele prepara tudo e manda imprimir.",
                "Brixell is a free 3D slicer: the program between a model and your printer. You answer two questions, it prepares everything and prints.",
              )}
            </p>
            <div className="actions">
              <DownloadButton lang={lang} release={release} />
              <a className="button big quiet" href="#experimente">
                {t("Testar aqui mesmo", "Try it right here")}
              </a>
            </div>
            {systems}
            <Spools lang={lang} />
          </div>
        </div>
      </section>

      <Story lang={lang} />

      <section className="dark tryout" id="experimente">
        <div className="wrap">
          <h2 className="huge">{t("Agora com a sua peça.", "Now with your part.")}</h2>
          <p className="lead">
            {t(
              "Este é o motor do Brixell de verdade, rodando dentro desta página. Solte um arquivo e veja em quanto tempo ele fica pronto.",
              "This is the real Brixell engine, running inside this page. Drop a file and see how long it takes to print.",
            )}
          </p>
          <TryIt lang={lang} />
        </div>
      </section>

      <section className="page app-film">
        <div className="wrap">
          <h2 className="huge">{t("No programa, é assim.", "In the app, it looks like this.")}</h2>
          <Stage label={t("O que ver no programa", "What to see in the app")} scenes={scenes} />
        </div>
      </section>

      <section className="macro dark">
        <Film lang={lang} name="macro" width={1152} height={648} label={t("O bico imprime a camada 118 do Brix, bem de perto", "The nozzle prints layer 118 of Brix, up close")} />
        <div className="wrap macro-text">
          <h2>{t("Um motor feito do zero para pensar em cada linha.", "An engine built from scratch to think about every line.")}</h2>
          <p>
            {t(
              `Cada fio desta cena saiu do arquivo que o Brixell escreveu para imprimir o Brix: camada 118 de ${print.layers}. O motor é nosso, escrito em Rust. Uma peça com 1,2 milhão de triângulos fatia em cerca de 3 segundos num Mac.`,
              `Every strand in this scene comes from the file Brixell wrote to print Brix: layer 118 of ${print.layers}. The engine is our own, written in Rust. A part with 1.2 million triangles slices in about 3 seconds on a Mac.`,
            )}
          </p>
        </div>
      </section>

      <section className="page machines">
        <div className="wrap">
          <h2 className="huge">{t(`${printers.length} impressoras já conhecidas.`, `${printers.length} printers it already knows.`)}</h2>
          <p className="lead">
            {t(
              "Todas as Bambu Lab e Anycubic de filamento, com os ajustes do fabricante. Escolha a sua pela foto: a mesa na tela fica do tamanho da sua.",
              "Every Bambu Lab and Anycubic filament printer, with its maker's settings. Pick yours by its photo and the plate on screen becomes the size of yours.",
            )}
          </p>
        </div>
        <div className="shelf" tabIndex={0} role="region" aria-label={t("Impressoras", "Printers")}>
          <ul>
            {shown.map((p) => (
              <li key={p.slug}>
                <Link href={`${ROUTES.printers[lang]}/${p.slug}`}>
                  <img src={photo(p.slug)} alt="" width={480} height={480} loading="lazy" />
                  <span>{p.model}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <div className="wrap">
          <Link className="button" href={ROUTES.printers[lang]}>
            {t("Procurar a minha", "Find mine")}
          </Link>
        </div>
      </section>

      <section className="dark next">
        <div className="wrap">
          <p className="soon">{t(`Em breve, na versão ${NEXT}`, `Coming in version ${NEXT}`)}</p>
          <h2 className="huge">{t("O Brix acerta todos os ajustes.", "Brix gets every setting right.")}</h2>
          <p className="lead">
            {t(
              "Um fatiador tem mais de 250 deles. Você diz o que quer da peça, e ele cuida de cada um e explica o porquê.",
              "A slicer has more than 250 of them. You say what you want from the part, and he takes care of each one and explains why.",
            )}
          </p>
          <Knobs lang={lang} />
          <p className="next-more">
            {t("Vem mais nessa versão: um Brix no lugar da torre de limpeza, mais idiomas e um instalador novo. ", "There is more in that version: a Brix instead of the cleaning tower, more languages and a new installer. ")}
            <Link href={ROUTES.plans[lang]}>{t("Veja os planos", "See the roadmap")}</Link>
          </p>
        </div>
      </section>

      <section className="page people">
        <div className="wrap people-in">
          <BrixPlace className="people-brix" greet="dance" label={t("Brix dança", "Brix dances")} />
          <div>
            <h2 className="huge">{t("O ajuste de quem já acertou.", "Settings from someone who got it right.")}</h2>
            <p className="lead">
              {t(
                "Na Comunidade, cada pessoa publica o melhor ajuste da própria impressora. Você usa com um clique. A conta é grátis e só faz falta para publicar e curtir.",
                "In the Community, people publish the best settings for their own printer. You use them with one click. An account is free, and only needed to publish and like.",
              )}
            </p>
            <div className="actions">
              <Link className="button" href={ROUTES.account[lang]}>
                {t("Criar minha conta", "Create my account")}
              </Link>
              <Link className="button quiet" href={ROUTES.community[lang]}>
                {t("Ver a comunidade", "See the community")}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="family">
        <img src="/media/family.webp" width={2400} height={1200} loading="lazy" alt={t("Quatro Brix impressos em cores diferentes, com rolos de filamento atrás", "Four Brixes printed in different colors, with spools of filament behind")} />
        <div className="wrap family-text">
          <h2>{t("Imprima o seu Brix.", "Print your own Brix.")}</h2>
          <p>{t("50 mm de altura, 20 g de plástico, sem suporte. Na nossa Kobra 4 ele levou 48 minutos.", "50 mm tall, 20 g of plastic, no supports. On our Kobra 4 he took 48 minutes.")}</p>
          <div className="actions">
            <a className="button" href="/app/brix.3mf" download="brix.3mf">
              {t("Baixar o modelo", "Download the model")}
            </a>
            <a className="button quiet" href="/app/brix-colors.3mf" download="brix-colors.3mf">
              {t("Em 3 cores", "In 3 colors")}
            </a>
          </div>
        </div>
      </section>

      <section className="ground final">
        <div className="wrap final-in">
          <h2 className="huge">{t("Bora imprimir?", "Shall we print?")}</h2>
          <BrixPlace className="final-brix" greet="cheer" label={t("Brix comemora", "Brix cheers")} />
          <div>
            <DownloadButton lang={lang} release={release} />
            {systems}
          </div>
        </div>
      </section>
    </>
  );
}
