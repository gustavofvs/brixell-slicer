"use client";

import { ArrowDownToLine, Link2 } from "lucide-react";
import { useState } from "react";
import { say } from "@/lib/format";
import { installer, type Release, type System } from "@/lib/release-links";
import type { Lang } from "@/lib/site";
import { useSystem } from "./Download";
import { OsLogo } from "./OsLogo";

export function InstallerCards({ lang, release }: { lang: Lang; release: Release | null }) {
  const t = say(lang);
  const mine = useSystem();
  const [copied, setCopied] = useState(false);
  const cards: { system: System; name: string; text: string; more?: System }[] = [
    { system: "mac", name: "Mac", text: t("macOS 11 ou mais novo, com chip Apple ou Intel. Arquivo .dmg.", "macOS 11 or newer, Apple silicon or Intel. A .dmg file.") },
    { system: "windows", name: "Windows", text: t("Windows 10 e 11, de 64 bits. Instalador .exe.", "Windows 10 and 11, 64-bit. An .exe installer.") },
    { system: "linux", name: "Linux", text: t("AppImage para qualquer distribuição, ou .deb para Ubuntu e Debian. 64 bits.", "AppImage for any distribution, or .deb for Ubuntu and Debian. 64-bit."), more: "linux-deb" },
  ];
  const first = (s: System) => (s === mine ? 0 : 1);
  return (
    <div className="installers">
      {mine === "phone" && (
        <div className="card account" style={{ maxWidth: "none" }}>
          <p>{t("O Brixell roda no computador. Mande este endereço para você mesmo e abra por lá.", "Brixell runs on a computer. Send yourself this address and open it there.")}</p>
          <button
            type="button"
            className="button"
            style={{ justifySelf: "start" }}
            onClick={() => {
              const url = location.origin + location.pathname;
              if (navigator.share) void navigator.share({ title: "Brixell Slicer", url }).catch(() => {});
              else void navigator.clipboard.writeText(url).then(() => setCopied(true));
            }}
          >
            <Link2 aria-hidden="true" />
            {copied ? t("Endereço copiado", "Address copied") : t("Enviar para o computador", "Send to my computer")}
          </button>
        </div>
      )}
      {cards
        .sort((a, b) => first(a.system) - first(b.system))
        .map((c) => (
          <article key={c.system} className="card installer" data-yours={c.system === mine || undefined}>
            <OsLogo system={c.system} />
            <div>
              <h2>{c.name}</h2>
              <p>{c.text}</p>
            </div>
            <div className="actions">
              <a className="button" href={installer(c.system, release)}>
                <ArrowDownToLine aria-hidden="true" />
                {c.more ? "AppImage" : t("Baixar", "Download")}
              </a>
              {c.more && (
                <a className="button quiet" href={installer(c.more, release)}>
                  .deb
                </a>
              )}
            </div>
          </article>
        ))}
    </div>
  );
}
