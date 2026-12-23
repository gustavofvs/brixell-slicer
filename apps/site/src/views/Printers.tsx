import Link from "next/link";
import printers from "@/generated/printers.json";
import { PrinterList } from "@/components/Printers";
import { Top } from "@/components/Top";
import { DownloadButton } from "@/components/Download";
import { number, say } from "@/lib/format";
import { latestRelease } from "@/lib/release";
import { photo, ROUTES, type Lang } from "@/lib/site";

export type Printer = (typeof printers)[number];
export const printerBy = (slug: string) => printers.find((p) => p.slug === slug);

export function PrintersPage({ lang }: { lang: Lang }) {
  const t = say(lang);
  return (
    <>
      <Top lang={lang} title={t("Procure a sua impressora", "Find your printer")} greet="look">
        <p className="lead">
          {t(
            `São ${printers.length} modelos da Bambu Lab e da Anycubic, com os ajustes do próprio fabricante. O fatiamento de todos é testado por computador a cada mudança.`,
            `There are ${printers.length} Bambu Lab and Anycubic models, with their maker's own settings. Slicing is tested automatically for all of them on every change.`,
          )}
        </p>
      </Top>
      <div className="wrap body">
        <PrinterList lang={lang} />
      </div>
    </>
  );
}

/** What a filament changer lets you do, in a word everyone knows. */
export function sending(p: Printer, lang: Lang): { short: string; long: string } {
  const t = say(lang);
  if (p.sends === "connect")
    return {
      short: t("Pelo Bambu Connect", "Through Bambu Connect"),
      long: t(
        "As Bambu Lab só aceitam arquivos dos programas da própria marca. O Brixell prepara a placa e abre no Bambu Connect, que envia. Instale o Bambu Connect uma vez. Também dá para salvar o arquivo e levar no cartão ou pendrive.",
        "Bambu Lab printers only take files from the maker's own programs. Brixell prepares the plate and opens it in Bambu Connect, which sends it. Install Bambu Connect once. You can also save the file and carry it on a card or USB drive.",
      ),
    };
  if (p.sends === "cloud")
    return {
      short: t("Direto do programa, pela nuvem da Anycubic", "Straight from the app, through the Anycubic Cloud"),
      long: t(
        "Entre com a sua conta Anycubic dentro do Brixell e mande imprimir de lá. O envio pela rede local ainda não existe.",
        "Sign in with your Anycubic account inside Brixell and print from there. Sending over the local network is not available yet.",
      ),
    };
  return {
    short: t("Por arquivo, no cartão de memória", "As a file, on the memory card"),
    long: t("Este modelo não tem a nuvem da Anycubic. O Brixell salva o arquivo e você leva até a impressora no cartão.", "This model does not have the Anycubic Cloud. Brixell saves the file and you carry it to the printer on the card."),
  };
}

/** "0,08, 0,12 e 0,20", in the page's language. */
const list = (values: number[], lang: Lang, digits: number) =>
  values
    .map((v) => number(lang, v, digits))
    .join(", ")
    .replace(/, ([^ ]+)$/, lang === "pt" ? " e $1" : " and $1");

export async function PrinterPage({ lang, printer: p }: { lang: Lang; printer: Printer }) {
  const t = say(lang);
  const release = await latestRelease();
  const send = sending(p, lang);
  const litres = (p.bed[0]! * p.bed[1]! * p.bed[2]!) / 1e6;
  const main = p.vendor === "Bambu Lab" && ["H2D", "H2D Pro", "H2C", "X2D"].includes(p.model);
  const standard = ["H3C", "P3C"].includes(p.model);
  const near = printers.filter((o) => o.vendor === p.vendor && o.slug !== p.slug).slice(0, 5);
  return (
    <>
      <div className="wrap body" style={{ paddingTop: "8rem" }}>
        <p className="crumbs">
          <Link href={ROUTES.printers[lang]}>{t("Todas as impressoras", "All printers")}</Link>
        </p>
        <div className="printer">
          <div className="printer-photo">
            <img src={photo(p.slug)} alt={`${p.vendor} ${p.model}`} width={480} height={480} />
          </div>
          <div className="stack" style={{ gap: "2rem" }}>
            <div>
              <h1 style={{ fontSize: "clamp(2.6rem, 1.4rem + 4vw, 5rem)" }}>
                {p.vendor} {p.model}
              </h1>
              <p className="lead" style={{ marginTop: "1.25rem" }}>
                {t(`O Brixell já vem com os ajustes da ${p.model}. Escolha a sua na primeira vez que abrir e a mesa da tela fica igual à de verdade.`, `Brixell comes with the settings for the ${p.model}. Pick it the first time you open the app and the plate on screen matches the real one.`)}
              </p>
            </div>
            <dl className="facts">
              <div>
                <dt>{t("Espaço de impressão", "Print space")}</dt>
                <dd>
                  {p.bed.join(" × ")} mm ({number(lang, litres, 1)} {t("litros", "litres")})
                </dd>
              </div>
              <div>
                <dt>{t("Bicos com ajuste pronto", "Nozzles with presets")}</dt>
                <dd>{list(p.nozzles.map(Number), lang, p.nozzles.includes("0.25") ? 2 : 1)} mm</dd>
              </div>
              <div>
                <dt>{t("Várias cores", "Several colors")}</dt>
                <dd>{p.changer ? t(`Com o ${p.changer}, ou trocando à mão`, `With the ${p.changer}, or swapping by hand`) : t("Trocando à mão: a impressão para e avisa", "Swapping by hand: the print stops and tells you")}</dd>
              </div>
              <div>
                <dt>{t("Como o arquivo chega nela", "How the file gets there")}</dt>
                <dd>{send.short}</dd>
              </div>
            </dl>
            <DownloadButton lang={lang} release={release} />
          </div>
        </div>
        <div className="prose" style={{ marginTop: "4rem" }}>
          <h2>{t(`Imprimir na ${p.model}`, `Printing on the ${p.model}`)}</h2>
          <p>{send.long}</p>
          {main && <p>{t("Este modelo tem mais de um bico. Por enquanto o Brixell usa só o principal: a faixa da mesa que ele não alcança aparece riscada, e as peças ficam fora dela.", "This model has more than one nozzle. For now Brixell uses only the main one: the strip of the plate it cannot reach is hatched, and parts stay out of it.")}</p>}
          {standard && <p>{t("Neste modelo o Brixell usa só o bico padrão.", "On this model Brixell uses the standard hotend only.")}</p>}
          <h2>{t("Ajustes que já vêm prontos", "Settings that come ready")}</h2>
          <p>
            {t(
              `Com o bico de 0,4 mm, ${p.heights.length > 1 ? `há camadas de ${list(p.heights, "pt", 2)} mm` : `a camada é de ${number("pt", p.heights[0]!, 2)} mm`}. `,
              `With the 0.4 mm nozzle, ${p.heights.length > 1 ? `there are layers of ${list(p.heights, "en", 2)} mm` : `the layer is ${number("en", p.heights[0]!, 2)} mm`}. `,
            )}
            {p.filaments > 1 && t(`São ${p.filaments} filamentos com temperatura definida, dos tipos ${p.kinds.join(", ")}.`, `There are ${p.filaments} filaments with their temperatures set, of the types ${p.kinds.join(", ")}.`)}
            {p.filaments === 1 && t("O fabricante publicou só o filamento PLA para ela.", "The maker published only the PLA filament for it.")}
            {p.filaments === 0 && t("O fabricante não publicou filamentos para ela: use a temperatura escrita no rolo.", "The maker published no filaments for it: use the temperature on the spool.")}
          </p>
          {p.temps.length > 0 && (
            <div className="table" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>{t("Material", "Material")}</th>
                    <th>{t("Bico", "Nozzle")}</th>
                    <th>{t("Mesa", "Bed")}</th>
                  </tr>
                </thead>
                <tbody>
                  {p.temps.map((x) => (
                    <tr key={x.material}>
                      <td>{x.material}</td>
                      <td>{x.nozzle} °C</td>
                      <td>{x.bed} °C</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {p.temps.length > 0 && (
            <p>
              {t("São as temperaturas do filamento comum, nos perfis do fabricante. As do seu rolo podem ser outras. ", "These are the temperatures of plain filament in the maker's profiles. Those of your spool may differ. ")}
              <Link href={`${ROUTES.guides[lang]}/pla-petg-abs-tpu`}>{t("Qual filamento usar", "Which filament to use")}</Link>
            </p>
          )}
          <h2>{t("O que já foi testado", "What has been tested")}</h2>
          <p>
            {p.slug === "anycubic-kobra-4"
              ? t("Esta é a impressora de quem faz o Brixell. O Brix de uma cor, com 50 mm, saiu inteiro em 48 minutos, enviado pelo programa.", "This is the printer Brixell's maker uses. The one-color, 50 mm Brix printed in one go in 48 minutes, sent from the app.")
              : t(`Um teste automático fatia com cada qualidade e cada filamento da ${p.model}. Uma impressão de verdade nela ainda não foi feita. Comece por uma peça pequena, acompanhe a primeira camada e conte para a gente como ficou.`, `An automatic test slices with every quality and filament of the ${p.model}. No real print has been made on it yet. Start with a small part, watch the first layer and tell us how it went.`)}
          </p>
          <h2>{t("Leia também", "Read next")}</h2>
          <ul>
            <li>
              {p.vendor === "Bambu Lab" ? (
                <Link href={`${ROUTES.compare[lang]}/bambu-studio`}>{t("Brixell ou Bambu Studio", "Brixell or Bambu Studio")}</Link>
              ) : (
                <Link href={`${ROUTES.compare[lang]}/anycubic-slicer-next`}>{t("Brixell ou Anycubic Slicer Next", "Brixell or Anycubic Slicer Next")}</Link>
              )}
            </li>
            <li>
              <Link href={`${ROUTES.guides[lang]}/${t("peca-nao-gruda-na-mesa", "print-not-sticking-to-bed")}`}>{t("A peça não gruda na mesa", "Print not sticking to the bed")}</Link>
            </li>
            <li>
              <Link href={`${ROUTES.docs[lang]}/${t("primeira-impressao", "first-print")}`}>{t("A primeira impressão, passo a passo", "Your first print, step by step")}</Link>
            </li>
          </ul>
          <h2>{t("Outras da mesma marca", "Others from the same maker")}</h2>
        </div>
        <ul className="printers" style={{ marginTop: "1.5rem" }}>
          {near.map((o) => (
            <li key={o.slug}>
              <Link href={`${ROUTES.printers[lang]}/${o.slug}`}>
                <img src={photo(o.slug)} alt="" width={240} height={240} loading="lazy" />
                <strong>{o.model}</strong>
                <span>{o.bed.join(" × ")} mm</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
