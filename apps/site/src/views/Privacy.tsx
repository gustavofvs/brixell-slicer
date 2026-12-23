import { Top } from "@/components/Top";
import policy from "@/generated/privacy.json";
import type { Lang } from "@/lib/site";

export function Privacy({ lang }: { lang: Lang }) {
  return (
    <>
      <Top lang={lang} title={lang === "pt" ? "Privacidade" : "Privacy"} greet="smile" />
      <div className="wrap body">
        <div className="prose" dangerouslySetInnerHTML={{ __html: policy[lang] }} />
      </div>
    </>
  );
}
