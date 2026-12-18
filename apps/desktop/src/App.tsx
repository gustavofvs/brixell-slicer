import { useEffect } from "react";
import { PRODUCT } from "./config/product";
import { AboutCard } from "./features/about/AboutCard";
import { UpdatesCard } from "./features/updates/UpdatesCard";
import { t } from "./i18n/pt-BR";

export function App() {
  useEffect(() => {
    document.title = PRODUCT.name;
  }, []);

  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-10 px-8 py-12">
      <header className="flex flex-col gap-3">
        <h1 className="text-4xl font-semibold tracking-tight text-balance">{PRODUCT.name}</h1>
        <p className="max-w-[48ch] text-lg text-muted text-pretty">{t.home.tagline}</p>
      </header>

      <div className="flex items-start gap-3 rounded-xl border border-accent/30 bg-accent/8 px-4 py-3">
        <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" />
        <div>
          <p className="font-medium">{t.home.status}</p>
          <p className="text-sm text-muted">{t.home.statusDetail}</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <AboutCard />
        <UpdatesCard />
      </div>
    </main>
  );
}
