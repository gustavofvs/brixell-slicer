import Link from "next/link";
import { Account } from "@/components/Account";
import { Gallery } from "@/components/Gallery";
import { Top } from "@/components/Top";
import { say } from "@/lib/format";
import { ROUTES, type Lang } from "@/lib/site";

export function AccountPage({ lang }: { lang: Lang }) {
  const t = say(lang);
  return (
    <>
      <Top lang={lang} title={t("Minha conta", "My account")} greet="wave" />
      <div className="wrap body">
        <div className="account">
          <Account lang={lang} />
        </div>
      </div>
    </>
  );
}

export function CommunityPage({ lang }: { lang: Lang }) {
  const t = say(lang);
  return (
    <>
      <Top lang={lang} title={t("Ajustes de gente de verdade", "Settings from real people")} greet="dance">
        <p className="lead">
          {t("Cada um publica o que deu certo na própria impressora. Para usar um, abra a aba Comunidade no programa e clique nele: o Brixell confere e coloca na sua mesa.", "People publish what worked on their own printer. To use one, open the Community tab in the app and click it: Brixell checks it and puts it on your plate.")}{" "}
          <Link href={ROUTES.account[lang]}>{t("Criar conta para publicar", "Create an account to publish")}</Link>
        </p>
      </Top>
      <div className="wrap body">
        <Gallery lang={lang} />
      </div>
    </>
  );
}
