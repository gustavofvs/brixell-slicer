import Link from "next/link";
import { Top } from "@/components/Top";
import { day, say } from "@/lib/format";
import { NEXT, PLANS } from "@/lib/plans";
import { latestRelease } from "@/lib/release";
import { REPO, ROUTES, type Lang } from "@/lib/site";

export async function Plans({ lang }: { lang: Lang }) {
  const t = say(lang);
  const release = await latestRelease();
  const missing = [
    t("Imprimir em marcas além de Bambu Lab e Anycubic. Um plugin pode ensinar outras.", "Print on makers other than Bambu Lab and Anycubic. A plugin can teach it others."),
    t("Enviar pela rede local. Nas Anycubic vai pela nuvem delas, nas Bambu Lab pelo Bambu Connect.", "Send over the local network. Anycubic printers use their cloud, Bambu Lab printers use Bambu Connect."),
    t("Provar tudo na prática. Só a Kobra 4 já imprimiu de verdade com ele. Nas outras, acompanhe a primeira camada.", "Prove everything in practice. Only the Kobra 4 has made a real print with it. On the others, watch the first layer."),
  ];
  return (
    <>
      <Top lang={lang} title={t("O que vem por aí", "What comes next")} greet="look">
        <p className="lead">{t("O que já existe, o que está sendo feito e o que fica para depois. Sem datas: cada versão sai quando fica boa.", "What exists, what is being made and what is left for later. No dates: each version comes out when it is good.")}</p>
      </Top>
      <div className="wrap body">
        <div className="road">
          <div className="strand" aria-hidden="true">
            <i />
            <b />
          </div>
          <section>
            <header>
              <p>{t("Já dá para baixar", "Ready to download")}</p>
              <h2>{release?.version ?? "0.3.0"}</h2>
            </header>
            <div>
              <p className="lead">
                {t(
                  "O Brix pergunta para que serve a peça e mostra três resultados. São 39 impressoras com foto e mesa próprias, pintura em várias cores, plugins e o painel da Kobra 4 ao vivo.",
                  "Brix asks what the part is for and shows three results. There are 39 printers with their own photo and plate, painting in several colors, plugins and a live panel for the Kobra 4.",
                )}
              </p>
              <div className="actions">
                <Link className="button" href={ROUTES.download[lang]}>
                  {t("Baixar", "Download")}
                </Link>
                <Link className="button quiet" href={ROUTES.releases[lang]}>
                  {t("O que mudou em cada versão", "What changed in each version")}
                </Link>
              </div>
              {release?.date && <p className="note">{t(`Saiu em ${day(lang, release.date)}.`, `Released on ${day(lang, release.date)}.`)}</p>}
            </div>
          </section>
          <section id={`v${NEXT}`}>
            <header>
              <p>{t("Em breve", "Coming soon")}</p>
              <h2>{NEXT}</h2>
            </header>
            <ul className="plans">
              {PLANS.map((p) => (
                <li key={p.id}>
                  <h3>{p.title[lang]}</h3>
                  <p>{p.text[lang]}</p>
                  <p className="note">{p.ready ? t("Pronto, em testes", "Done, being tested") : t("Sendo feito", "Being made")}</p>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <header>
              <p>{t("Mais para a frente", "Further ahead")}</p>
              <h2>{t("Depois", "Later")}</h2>
            </header>
            <ul className="plans">
              <li>
                <h3>{t("Selos e desafio do mês", "Badges and a monthly challenge")}</h3>
                <p>{t("Um reconhecimento para quem cria os plugins e ajustes que mais ajudam os outros.", "Recognition for the people whose plugins and settings help others the most.")}</p>
              </li>
              <li>
                <h3>{t("ERP para quem vende", "An ERP for sellers")}</h3>
                <p>
                  {t("Um programa à parte, que manda imprimir conforme as vendas entram.", "A separate program that prints as the sales come in.")} <Link href={ROUTES.erp[lang]}>{t("Entenda a ideia", "See the idea")}</Link>
                </p>
              </li>
            </ul>
          </section>
        </div>

        <section className="open">
          <h2>{t("Feito à vista de todos", "Made in the open")}</h2>
          <div>
            <p className="lead">
              {t(
                "O código do fatiador é aberto. Cada mudança passa por testes automáticos no Mac, no Windows e no Linux, e só então entra em uma versão.",
                "The slicer's code is open. Every change goes through automatic tests on Mac, Windows and Linux before it joins a version.",
              )}
            </p>
            <ul>
              <li>
                <a href={REPO}>{t("Código no GitHub", "Code on GitHub")}</a>
              </li>
              <li>
                <a href={`${REPO}/commits/dev`}>{t("O que foi mexido hoje", "What was worked on today")}</a>
              </li>
              <li>
                <a href={`${REPO}/releases`}>{t("Todas as versões, com os arquivos", "Every version, with its files")}</a>
              </li>
              <li>
                <a href={`${REPO}/issues`}>{t("Avisar um problema ou pedir algo", "Report a problem or ask for something")}</a>
              </li>
              <li>
                <Link href="/en/docs/build-a-plugin">{t("Criar um plugin (em inglês)", "Build a plugin")}</Link>
              </li>
            </ul>
          </div>
        </section>
        <section className="open">
          <h2>{t("O que ele ainda não faz", "What it does not do yet")}</h2>
          <div>
            <ul className="plain">
              {missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <p>
              {t("Em dúvida entre ele e outro? ", "Not sure between it and another? ")}
              <Link href={ROUTES.compare[lang]}>{t("Compare com Bambu Studio, OrcaSlicer e outros", "Compare it with Bambu Studio, OrcaSlicer and others")}</Link>.
            </p>
          </div>
        </section>
      </div>
    </>
  );
}
