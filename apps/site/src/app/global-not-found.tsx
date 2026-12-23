import type { Metadata } from "next";
import { Shell } from "@/components/Shell";
import { BrixPlace } from "@/components/brix/Traveler";

export { viewport } from "@/lib/meta";
export const metadata: Metadata = { title: "Página não encontrada · Brixell", robots: { index: false } };

export default function NotFound() {
  return (
    <Shell lang="pt">
      <div className="ground gone">
        <div className="wrap">
          <BrixPlace className="ask-brix" mood="error" greet="shake" label="Brix confuso" />
          <h1>Esta página descolou da mesa.</h1>
          <p className="lead" style={{ margin: "1.5rem 0", color: "inherit" }}>
            O endereço não existe ou mudou. <span lang="en">This page does not exist or has moved.</span>
          </p>
          <div className="actions">
            <a className="button" href="/">
              Ir para o início
            </a>
            <a className="button quiet" href="/en" lang="en">
              Go to the English home
            </a>
          </div>
        </div>
      </div>
    </Shell>
  );
}
