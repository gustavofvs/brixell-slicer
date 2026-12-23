import Link from "next/link";
import print from "@/content/brix.print.json";
import printers from "@/generated/printers.json";
import { BrixPlace } from "@/components/brix/Traveler";
import { DownloadButton } from "@/components/Download";
import { Film, Shot } from "@/components/Film";
import { OsLogo } from "@/components/OsLogo";

import { Story } from "@/components/print/Story";
import { TryIt } from "@/components/print/TryIt";
import { Spools } from "@/components/Spools";
import { say } from "@/lib/format";
import { latestRelease } from "@/lib/release";
import { photo, REPO, ROUTES, type Lang } from "@/lib/site";
import { Cubes } from "@/components/Cubes";

export async function Home({ lang }: { lang: Lang }) {
  const t = say(lang);
  const release = await latestRelease();
  const systems = (
    <p className="systems">
      <OsLogo system="mac" /> <OsLogo system="windows" /> <OsLogo system="linux" />
      <span>{t("Mac, Windows e Linux", "Mac, Windows and Linux")}</span>
    </p>
  );
  const row = (from: number, to: number) => printers.slice(from, to);
  return (
    <>
      <section className="hero ground">
        <div className="wrap hero-in">
          <h1>
            {t("Você traz a peça.", "You bring the part.")} <br />
            {t("O Brix imprime.", "Brix prints it.")}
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
          </div>
          <Spools lang={lang} />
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
          <Film lang={lang} name="app" width={1280} height={800} className="window" label={t("Abrir peças, fatiar e percorrer as camadas no Brixell", "Opening parts, slicing and going through the layers in Brixell")} />
          <p className="under">
            {t("Gravado no próprio Brixell. Abrir quatro peças, fatiar e olhar por dentro, camada por camada.", "Recorded in Brixell itself. Opening four parts, slicing them and looking inside, layer by layer.")}{" "}
            <Link href={ROUTES.videos[lang]}>{t("Ver os outros vídeos", "See the other videos")}</Link>
          </p>
        </div>
      </section>

      <section className="page questions">
        <div className="wrap split">
          <div className="split-text">
            <h2>{t("“Para que serve essa peça?”", "“What is this part for?”")}</h2>
            <p>
              {t(
                "Fatiadores comuns abrem com centenas de opções. O Brix pergunta o uso da peça e se você quer rápido ou bonito. Depois mostra três resultados com desenho, tempo e custo, e diz por que escolheu cada ajuste.",
                "Other slicers open with hundreds of settings. Brix asks what the part is for, and whether you want it quick or pretty. Then he shows three results with a picture, the time and the cost, and says why he chose each setting.",
              )}
            </p>
            <p>
              {t("Quando a impressão acaba, ele pergunta se ficou bom e aprende. Prefere mexer em tudo? O modo avançado tem todas as opções, e as perguntas se desligam.", "When the print ends he asks if it came out well, and learns. Rather set everything yourself? Advanced mode has every option, and the questions can be turned off.")}
            </p>
            <BrixPlace className="ask-brix" greet="hop" label={t("Brix pergunta", "Brix asks")} />
          </div>
          <Film lang={lang} name="questions" width={1280} height={800} className="window" label={t("O Brix faz duas perguntas e mostra três resultados", "Brix asks two questions and shows three results")} />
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
        {[row(0, 20), row(20, 39)].map((list, i) => (
          <ul key={i} className="belt" data-back={i ? true : undefined}>
            {[...list, ...list].map((p, k) => (
              <li key={`${p.slug}${k}`} aria-hidden={k >= list.length || undefined}>
                <Link href={`${ROUTES.printers[lang]}/${p.slug}`} tabIndex={k >= list.length ? -1 : undefined}>
                  <img src={photo(p.slug)} alt="" width={240} height={240} loading="lazy" />
                  <span>{p.model}</span>
                </Link>
              </li>
            ))}
          </ul>
        ))}
        <div className="wrap">
          <Link className="button" href={ROUTES.printers[lang]}>
            {t("Procurar a minha", "Find mine")}
          </Link>
        </div>
      </section>

      <section className="page colours">
        <div className="wrap split flip">
          <div className="split-text">
            <h2>{t("Pinte com um clique.", "Paint with a click.")}</h2>
            <p>
              {t(
                "Passe o mouse e a área que vai ser pintada acende. Um clique pinta a forma inteira, e as cópias pintam junto. O Brix também sugere cores com os filamentos que você tem.",
                "Move the mouse and the area about to be painted lights up. One click paints the whole shape, and copies are painted together. Brix can also suggest colors from the filaments you have.",
              )}
            </p>
            <p>{t("Sem trocador automático? A impressão para na hora certa e o Brixell diz qual rolo colocar.", "No automatic changer? The print stops at the right moment and Brixell says which spool to put in.")}</p>
          </div>
          <Film lang={lang} name="paint" width={1280} height={800} className="window" label={t("Pintar um barco com quatro cores no Brixell", "Painting a boat in four colors in Brixell")} />
        </div>
        <div className="wrap">
          <Cubes lang={lang} />
        </div>
      </section>

      <section className="page panel">
        <div className="wrap">
          <h2 className="huge">{t("Acompanhe do sofá.", "Watch from the sofa.")}</h2>
          <p className="lead">
            {t(
              "Na Kobra 4 com a nuvem da Anycubic, o painel mostra a câmera, as temperaturas e quanto falta em cada etapa. Também avisa quando está na hora de lubrificar.",
              "On a Kobra 4 with the Anycubic Cloud, the panel shows the camera, the temperatures and the time left in each step. It also tells you when it is time to lubricate.",
            )}
          </p>
          <Shot name="panel" width={1920} height={1170} className="window" alt={t("Painel da impressora no Brixell durante uma impressão de exemplo", "The printer panel in Brixell during a sample print")} />
          <p className="under">{t("Tela do Brixell com uma impressão de exemplo. Nas Bambu Lab, o envio passa pelo Bambu Connect e ainda não há painel ao vivo.", "The Brixell screen with a sample print. Bambu Lab printers are sent through Bambu Connect and have no live panel yet.")}</p>
        </div>
      </section>

      <section className="page plugins">
        <div className="wrap split">
          <div className="split-text">
            <h2>{t("Falta alguma coisa? Ligue um plugin.", "Something missing? Turn on a plugin.")}</h2>
            <p>
              {t(
                "“Imprimir sem suporte” desenha arcos no ar, um segurando o outro, e não deixa nada para arrancar depois. “Parede com ondas” dá textura à peça. Os dois já vêm no programa.",
                "“Print without supports” draws arcs in the air, each one holding the next, and leaves nothing to break off. “Wavy walls” gives the part a texture. Both come with the app.",
              )}
            </p>
            <p>
              {t("Qualquer pessoa pode criar o seu com dois arquivos de JavaScript. O programa mostra o que ele pode fazer antes de instalar.", "Anyone can make one with two files of JavaScript. The app shows what it may do before you install it.")}{" "}
              <Link href="/en/docs/build-a-plugin">{t("Criar um plugin (em inglês)", "Build a plugin")}</Link>
            </p>
          </div>
          <Film lang={lang} name="plugins" width={1280} height={800} className="window" label={t("Ligar um plugin e ver o resultado nas camadas", "Turning on a plugin and seeing it in the layers")} />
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

      <section className="page honest">
        <div className="wrap honest-in">
          <h2>{t("O que ele ainda não faz", "What it does not do yet")}</h2>
          <ul>
            <li>{t("Imprimir em marcas além de Bambu Lab e Anycubic.", "Print on makers other than Bambu Lab and Anycubic.")}</li>
            <li>{t("Enviar pela rede local. Nas Anycubic vai pela nuvem delas, nas Bambu Lab pelo Bambu Connect.", "Send over the local network. Anycubic printers use their cloud, Bambu Lab printers use Bambu Connect.")}</li>
            <li>{t("Falar inglês. Por enquanto a tela é toda em português.", "Speak English. For now the app is in Brazilian Portuguese only.")}</li>
            <li>
              {t("Provar tudo na prática. Só a Kobra 4 já imprimiu de verdade com ele. Nas outras, acompanhe a primeira camada.", "Prove everything in practice. Only the Kobra 4 has made a real print with it. On the others, watch the first layer.")}
            </li>
          </ul>
          <p>
            {t("O código é aberto e o programa é grátis. ", "The code is open and the app is free. ")}
            <a href={REPO}>{t("Veja como ele é feito no GitHub", "See how it is made on GitHub")}</a>.{" "}
            {t("Em dúvida entre ele e outro? ", "Not sure between it and another? ")}
            <Link href={ROUTES.compare[lang]}>{t("Compare com Bambu Studio, OrcaSlicer e outros", "Compare it with Bambu Studio, OrcaSlicer and others")}</Link>.
          </p>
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
