import Link from "next/link";
import { Orders } from "@/components/Orders";
import { Top } from "@/components/Top";
import { say } from "@/lib/format";
import { ROUTES, type Lang } from "@/lib/site";

export function Erp({ lang }: { lang: Lang }) {
  const t = say(lang);
  const steps = [
    [t("A venda entra", "A sale comes in"), t("Os pedidos das suas lojas chegam em uma fila só.", "Orders from your shops arrive in a single queue.")],
    [t("Ele prepara", "It prepares"), t("Cada produto já sabe seu arquivo, sua cor e a impressora certa.", "Each product already knows its file, its color and the right printer.")],
    [t("Confere a mesa", "It checks the plate"), t("A câmera procura peças esquecidas. Na dúvida, ele não imprime e chama você.", "The camera looks for parts left behind. If in doubt, it does not print and calls you.")],
    [t("Imprime", "It prints"), t("O fatiador do Brixell faz a peça, e o plástico usado sai do seu estoque.", "Brixell's slicer makes the part, and the plastic it used leaves your stock.")],
    [t("Avisa você", "It tells you"), t("A peça vai para a lista de embalar, com o lucro da venda já calculado.", "The part goes to the packing list, with the profit of the sale worked out.")],
  ];
  return (
    <>
      <Top lang={lang} title={t("Vendeu, a impressora começa", "You sell, the printer starts")} greet="cheer">
        <p className="lead">
          {t(
            "Esta é a ideia do ERP do Brixell: um programa para quem vive de vender peças impressas. Ele ainda não existe. Vem depois do fatiador.",
            "This is the idea of the Brixell ERP: a program for people who make a living selling printed parts. It does not exist yet. It comes after the slicer.",
          )}
        </p>
      </Top>
      <div className="wrap body stack">
        <section>
          <Orders lang={lang} />
          <p className="under">{t("Uma demonstração com pedidos inventados, para mostrar a ideia.", "A demonstration with made-up orders, to show the idea.")}</p>
        </section>
        <section className="erp-steps">
          <h2>{t("Do pedido à caixa", "From order to box")}</h2>
          <ol>
            {steps.map(([title, text]) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
        </section>
        <section className="two">
          <div>
            <h2>{t("O fatiador", "The slicer")}</h2>
            <p className="lead">{t("Grátis e de código aberto. Continua assim, com ou sem o ERP.", "Free and open source. It stays that way, with or without the ERP.")}</p>
            <Link className="button" href={ROUTES.download[lang]}>
              {t("Baixar agora", "Download now")}
            </Link>
          </div>
          <div>
            <h2>{t("O ERP", "The ERP")}</h2>
            <p className="lead">{t("Um programa separado e pago, com a mesma conta do Brixell. Preço e data ainda não foram decididos.", "A separate, paid program that uses the same Brixell account. Price and date are not decided yet.")}</p>
            <Link className="button quiet" href={ROUTES.plans[lang]}>
              {t("Acompanhar os planos", "Follow the roadmap")}
            </Link>
          </div>
        </section>
        <p>
          {t("Já vende hoje? ", "Selling already? ")}
          <Link href={ROUTES.calculator[lang]}>{t("Calcule o preço de uma peça impressa", "Work out the price of a printed part")}</Link>.
        </p>
      </div>
    </>
  );
}
