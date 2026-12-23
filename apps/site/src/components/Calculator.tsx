"use client";

import { useState } from "react";
import { cost, type CostInput } from "@/lib/cost";
import { say } from "@/lib/format";
import { LOCALE, type Lang } from "@/lib/site";

/** Example values, meant to be changed: the page says so. */
export const EXAMPLE: Record<Lang, CostInput> = {
  pt: { grams: 50, hours: 3, spool: 100, watts: 120, kwh: 0.95, printer: 3000, life: 5000, minutes: 10, wage: 25, extras: 2, failures: 5, profit: 60, fee: 0, fixedFee: 0 },
  en: { grams: 50, hours: 3, spool: 20, watts: 120, kwh: 0.17, printer: 500, life: 5000, minutes: 10, wage: 20, extras: 1, failures: 5, profit: 60, fee: 0, fixedFee: 0 },
};

export function Calculator({ lang }: { lang: Lang }) {
  const t = say(lang);
  const [values, setValues] = useState(() => Object.fromEntries(Object.entries(EXAMPLE[lang]).map(([k, v]) => [k, String(v)])) as Record<keyof CostInput, string>);
  const input = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Math.max(0, Number(v.replace(",", ".")) || 0)])) as unknown as CostInput;
  const c = cost(input);
  const money = (v: number) => v.toLocaleString(LOCALE[lang], { style: "currency", currency: lang === "pt" ? "BRL" : "USD" });
  const coin = t("R$", "$");
  const groups: [string, [keyof CostInput, string, string][]][] = [
    [
      t("A peça", "The part"),
      [
        ["grams", t("Peso", "Weight"), "g"],
        ["hours", t("Tempo de impressão", "Print time"), "h"],
        ["spool", t("Preço do filamento", "Filament price"), `${coin}/kg`],
      ],
    ],
    [
      t("A impressora", "The printer"),
      [
        ["watts", t("Consumo médio", "Average power"), "W"],
        ["kwh", t("Preço da energia", "Electricity price"), `${coin}/kWh`],
        ["printer", t("Preço da impressora", "Printer price"), coin],
        ["life", t("Horas até trocar", "Hours until replaced"), "h"],
        ["failures", t("Impressões perdidas", "Failed prints"), "%"],
      ],
    ],
    [
      t("O seu trabalho", "Your work"),
      [
        ["minutes", t("Preparo e acabamento", "Setup and finishing"), "min"],
        ["wage", t("Valor da sua hora", "Your hourly rate"), `${coin}/h`],
        ["extras", t("Embalagem e extras", "Packaging and extras"), coin],
      ],
    ],
    [
      t("A venda", "The sale"),
      [
        ["profit", t("Lucro sobre o custo", "Profit on top of cost"), "%"],
        ["fee", t("Comissão da loja", "Shop commission"), "%"],
        ["fixedFee", t("Taxa fixa da loja", "Fixed shop fee"), coin],
      ],
    ],
  ];
  const lines: [string, number][] = [
    [t("Filamento", "Filament"), c.material],
    [t("Energia", "Electricity"), c.energy],
    [t("Desgaste da impressora", "Printer wear"), c.wear],
    [t("Impressões perdidas", "Failed prints"), c.failed],
    [t("Seu trabalho", "Your work"), c.work],
    [t("Extras", "Extras"), c.extras],
  ];
  return (
    <div className="calc">
      <form onSubmit={(e) => e.preventDefault()}>
        {groups.map(([title, fields]) => (
          <fieldset key={title}>
            <legend>{title}</legend>
            {fields.map(([key, label, unit]) => (
              <label key={key}>
                <span>{label}</span>
                <span className="calc-in">
                  <input inputMode="decimal" value={values[key]} onChange={(e) => setValues({ ...values, [key]: e.target.value })} onFocus={(e) => e.target.select()} />
                  <i>{unit}</i>
                </span>
              </label>
            ))}
          </fieldset>
        ))}
      </form>
      <output className="calc-out dark" aria-live="polite">
        <span>{t("Cobre pelo menos", "Charge at least")}</span>
        <strong>{money(c.price)}</strong>
        <dl>
          {lines.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{money(value)}</dd>
            </div>
          ))}
          <div className="calc-sum">
            <dt>{t("Custo total", "Total cost")}</dt>
            <dd>{money(c.total)}</dd>
          </div>
          <div>
            <dt>{t("Seu lucro", "Your profit")}</dt>
            <dd>{money(c.profit)}</dd>
          </div>
          {c.fees > 0 && (
            <div>
              <dt>{t("Fica com a loja", "Goes to the shop")}</dt>
              <dd>{money(c.fees)}</dd>
            </div>
          )}
        </dl>
      </output>
    </div>
  );
}
