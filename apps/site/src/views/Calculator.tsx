import Link from "next/link";
import { Calculator } from "@/components/Calculator";
import { Top } from "@/components/Top";
import { say } from "@/lib/format";
import { ROUTES, type Lang } from "@/lib/site";

export function CalculatorPage({ lang }: { lang: Lang }) {
  const t = say(lang);
  return (
    <>
      <Top lang={lang} title={t("Quanto cobrar por uma peça 3D", "What to charge for a 3D print")} greet="tap">
        <p className="lead">
          {t(
            "Coloque o peso e o tempo que o fatiador mostra. A calculadora soma filamento, energia, desgaste, perdas e o seu trabalho.",
            "Enter the weight and time your slicer shows. The calculator adds filament, electricity, wear, failures and your own work.",
          )}
        </p>
      </Top>
      <div className="wrap body">
        <Calculator lang={lang} />
        <div className="prose" style={{ marginTop: "4rem" }}>
          <p className="note">{t("Os números que já vêm preenchidos são só um exemplo. Troque pelos seus. Nada do que você digita sai do navegador.", "The numbers already filled in are only an example. Replace them with yours. Nothing you type leaves your browser.")}</p>
          <h2>{t("Como a conta é feita", "How the sum works")}</h2>
          <ul>
            <li>{t("Filamento: peso ÷ 1000 × preço do quilo.", "Filament: weight ÷ 1000 × price per kilo.")}</li>
            <li>{t("Energia: horas × watts ÷ 1000 × preço do kWh.", "Electricity: hours × watts ÷ 1000 × price per kWh.")}</li>
            <li>{t("Desgaste: preço da impressora ÷ horas que ela deve durar × horas da peça.", "Wear: printer price ÷ hours it should last × hours of the part.")}</li>
            <li>{t("Impressões perdidas: se 5 em cada 100 falham, as 95 boas pagam o material, a energia e o desgaste das outras.", "Failed prints: if 5 in 100 fail, the 95 good ones pay for the material, electricity and wear of the others.")}</li>
            <li>{t("Trabalho: minutos ÷ 60 × valor da sua hora. Conte só o tempo em que você está mexendo nela.", "Work: minutes ÷ 60 × your hourly rate. Count only the time you spend handling it.")}</li>
            <li>{t("Preço: (custo + lucro + taxa fixa) ÷ (1 − comissão). A loja tira a comissão do preço final, por isso a divisão.", "Price: (cost + profit + fixed fee) ÷ (1 − commission). The shop takes its commission from the final price, which is why it is a division.")}</li>
          </ul>
          <h2>{t("Onde achar cada número", "Where to find each number")}</h2>
          <p>
            {t("Peso e tempo aparecem no fatiador depois de fatiar. ", "Weight and time show up in the slicer after slicing. ")}
            {t("O Brixell mostra os dois ao lado do botão de imprimir, e ", "Brixell shows both next to the print button, and ")}
            <Link href={`${ROUTES.home[lang]}#experimente`}>{t("você pode fatiar um arquivo aqui no site", "you can slice a file right here on the site")}</Link>
            {t(" sem instalar nada.", " without installing anything.")}
          </p>
          <p>
            {t(
              "O consumo médio muda com o tamanho da mesa e o material. Uma tomada que mede energia dá o número certo da sua. A comissão está nas regras da loja em que você vende: confira a tabela atual, porque ela muda.",
              "Average power depends on bed size and material. A plug that measures electricity gives you the right number for yours. The commission is in the rules of the shop you sell on: check the current table, because it changes.",
            )}
          </p>
          <h2>{t("Por que não cobrar só o filamento", "Why not charge for filament alone")}</h2>
          <p>
            {t(
              "Porque ele costuma ser a parte pequena. No exemplo acima, o filamento custa R$ 5,00 e o custo total passa de R$ 13. Quem cobra três vezes o filamento fica com R$ 15 e quase nada pelo próprio trabalho.",
              "Because it is usually the small part. In the example above the filament costs $1.00 and the total cost is over $5. If you charge three times the filament, you get $3 and lose money.",
            )}
          </p>
          <p>
            <Link href={`${ROUTES.guides[lang]}/${t("altura-de-camada", "layer-height")}`}>{t("Veja quanto tempo a altura de camada economiza", "See how much time layer height saves")}</Link>
            {t(" e ", " and ")}
            <Link href={`${ROUTES.guides[lang]}/${t("preenchimento", "infill")}`}>{t("quanto o preenchimento pesa", "how much infill weighs")}</Link>.
          </p>
        </div>
      </div>
    </>
  );
}
