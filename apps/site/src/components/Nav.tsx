"use client";

import { Menu, UserRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import pairs from "@/generated/nav.json";
import { say } from "@/lib/format";
import { ROUTES, type Lang, type Page } from "@/lib/site";
import { Mark } from "./Mark";

/** The same page in the other language; pages that exist in one language only lead to their list. */
export function otherAddress(path: string, lang: Lang): string {
  const other = lang === "pt" ? "en" : "pt";
  const pages = (Object.keys(ROUTES) as Page[]).filter((p) => p !== "home");
  const page = pages.find((p) => path === ROUTES[p][lang] || path.startsWith(`${ROUTES[p][lang]}/`));
  if (!page) return ROUTES.home[other];
  const under = path.slice(ROUTES[page][lang].length);
  if (!(page in pairs) || !under) return ROUTES[page][other] + under;
  const pair = pairs[page as keyof typeof pairs].find((d) => `/${d[lang]}` === under);
  return ROUTES[page][other] + (pair?.[other] ? `/${pair[other]}` : "");
}

export function Nav({ lang }: { lang: Lang }) {
  const t = say(lang);
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [down, setDown] = useState(false);
  const other = lang === "pt" ? "en" : "pt";
  const links = [
    [t("Impressoras", "Printers"), ROUTES.printers[lang]],
    [t("Vídeos", "Videos"), ROUTES.videos[lang]],
    [t("Documentação", "Docs"), ROUTES.docs[lang]],
    [t("Comunidade", "Community"), ROUTES.community[lang]],
    [t("Planos", "Roadmap"), ROUTES.plans[lang]],
    ["ERP", ROUTES.erp[lang]],
  ] as const;
  useEffect(() => {
    const on = () => setDown(scrollY > 24);
    on();
    addEventListener("scroll", on, { passive: true });
    return () => removeEventListener("scroll", on);
  }, []);
  useEffect(() => dialog.current?.close(), [path]);
  const here = (href: string) => (path === href || path.startsWith(`${href}/`) ? ("page" as const) : undefined);
  const language = (
    <a href={otherAddress(path, lang)} hrefLang={other} lang={other} className="nav-lang">
      {other === "en" ? "English" : "Português"}
    </a>
  );
  return (
    <header className="nav" data-down={down || undefined}>
      <div className="nav-in">
        <Link href={ROUTES.home[lang]} className="nav-brand" aria-label={t("Brixell, início", "Brixell, home")}>
          <Mark />
          <span>Brixell</span>
        </Link>
        <nav className="nav-links" aria-label={t("Principal", "Main")}>
          {links.map(([label, href]) => (
            <Link key={href} href={href} aria-current={here(href)}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="nav-end">
          {language}
          <Link href={ROUTES.account[lang]} className="nav-user" aria-label={t("Minha conta", "My account")} aria-current={here(ROUTES.account[lang])}>
            <UserRound aria-hidden="true" />
          </Link>
          <Link href={ROUTES.download[lang]} className="button small">
            {t("Baixar", "Download")}
          </Link>
          <button type="button" className="nav-menu" aria-label={t("Abrir o menu", "Open menu")} onClick={() => dialog.current?.showModal()}>
            <Menu aria-hidden="true" />
          </button>
        </div>
      </div>
      <dialog ref={dialog} className="menu" aria-label="Menu" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div>
          <button type="button" className="nav-menu" aria-label={t("Fechar", "Close")} onClick={() => dialog.current?.close()}>
            <X aria-hidden="true" />
          </button>
          {[...links, [t("Guias", "Guides"), ROUTES.guides[lang]] as const, [t("Qual fatiador usar", "Which slicer to use"), ROUTES.compare[lang]] as const, [t("Calculadora de preço", "Price calculator"), ROUTES.calculator[lang]] as const, [t("Novidades", "Releases"), ROUTES.releases[lang]] as const, [t("Minha conta", "My account"), ROUTES.account[lang]] as const].map(([label, href]) => (
            <Link key={href} href={href} aria-current={here(href)}>
              {label}
            </Link>
          ))}
          {language}
        </div>
      </dialog>
    </header>
  );
}
