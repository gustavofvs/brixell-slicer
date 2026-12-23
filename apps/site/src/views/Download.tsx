import { InstallerCards } from "@/components/InstallerCards";
import { Top } from "@/components/Top";
import { day, say } from "@/lib/format";
import { comingAfter, latestRelease } from "@/lib/release";
import { ROUTES, type Lang } from "@/lib/site";

export async function Download({ lang }: { lang: Lang }) {
  const t = say(lang);
  const release = await latestRelease();
  const coming = comingAfter(release);
  return (
    <>
      <Top lang={lang} title={t("Baixar o Brixell", "Download Brixell")} greet="cheer">
        <p className="lead">
          {release
            ? t(`Versão ${release.version}${release.date ? `, de ${day(lang, release.date)}` : ""}. Grátis, sem anúncio e sem precisar de conta.`, `Version ${release.version}${release.date ? `, ${day(lang, release.date)}` : ""}. Free, no ads, no account needed.`)
            : t("Grátis, sem anúncio e sem precisar de conta.", "Free, no ads, no account needed.")}{" "}
          <a href={ROUTES.releases[lang]}>{t("O que mudou", "What changed")}</a>
        </p>
      </Top>
      <div className="wrap body stack">
        {coming && (
          <p className="note">
            {t(
              `O site já mostra a versão ${coming}, que sai em breve. Quem baixa agora recebe a ${release!.version} e o programa avisa quando a nova chegar.`,
              `This site already shows version ${coming}, coming soon. If you download now you get ${release!.version}, and the app tells you when the new one is out.`,
            )}
          </p>
        )}
        <InstallerCards lang={lang} release={release} />
        <section id="aviso">
          <h2>{t("O aviso da primeira vez", "The first-time warning")}</h2>
          <p className="lead" style={{ marginTop: "1rem" }}>
            {t(
              "O certificado que tira esse aviso é pago, e o Brixell ainda não tem um. Por isso o computador pergunta se você confia. Acontece uma vez só. Depois o programa se atualiza sozinho.",
              "The certificate that removes this warning costs money, and Brixell does not have one yet, so your computer asks if you trust it. It happens once. After that the app updates itself.",
            )}
          </p>
          <InstallSteps lang={lang} />
        </section>
      </div>
    </>
  );
}

function InstallSteps({ lang }: { lang: Lang }) {
  const t = say(lang);
  return (
    <div className="steps-by-os">
      <details open>
        <summary>{t("No Mac", "On a Mac")}</summary>
        <div className="prose">
          <ol>
            <li>{t("Abra o arquivo .dmg e arraste o Brixell Slicer para a pasta Aplicativos.", "Open the .dmg file and drag Brixell Slicer into the Applications folder.")}</li>
            <li>{t("Abra o programa. O macOS diz que não consegue verificar o desenvolvedor. Clique em OK.", "Open the app. macOS says it cannot verify the developer. Click OK.")}</li>
            <li>
              {t("Vá em Ajustes do Sistema › Privacidade e Segurança, desça até a mensagem sobre o Brixell Slicer e clique em Abrir Mesmo Assim.", "Go to System Settings › Privacy & Security, scroll to the message about Brixell Slicer and click Open Anyway.")}
            </li>
            <li>{t("Confirme com a senha do seu Mac.", "Confirm with your Mac's password.")}</li>
          </ol>
          <p>{t("Se preferir o Terminal, um comando faz os passos 2 a 4:", "If you prefer the Terminal, one command does steps 2 to 4:")}</p>
          <pre tabIndex={0}>
            <code>xattr -dr com.apple.quarantine &quot;/Applications/Brixell Slicer.app&quot;</code>
          </pre>
        </div>
      </details>
      <details>
        <summary>{t("No Windows", "On Windows")}</summary>
        <div className="prose">
          <ol>
            <li>{t("Abra o arquivo que termina em setup.exe.", "Open the file ending in setup.exe.")}</li>
            <li>{t("Se aparecer “O Windows protegeu o computador”, clique em Mais informações e depois em Executar assim mesmo.", "If you see “Windows protected your PC”, click More info, then Run anyway.")}</li>
            <li>{t("Siga o instalador. Ele instala só para o seu usuário e não pede senha de administrador.", "Follow the installer. It installs for your user only and does not ask for administrator rights.")}</li>
          </ol>
        </div>
      </details>
      <details>
        <summary>{t("No Linux", "On Linux")}</summary>
        <div className="prose">
          <p>
            {t("No Ubuntu, Debian e parecidos, use o .deb: abra e clique em Instalar. Nos outros, use o AppImage: marque o arquivo como executável nas propriedades dele e abra.", "On Ubuntu, Debian and similar systems use the .deb: open it and click Install. Elsewhere use the AppImage: mark the file as executable in its properties and open it.")}
          </p>
          <pre tabIndex={0}>
            <code>{"chmod +x Brixell.Slicer_*.AppImage\n./Brixell.Slicer_*.AppImage"}</code>
          </pre>
        </div>
      </details>
    </div>
  );
}
