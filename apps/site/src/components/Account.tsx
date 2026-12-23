"use client";

import type { User } from "@supabase/supabase-js";
import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { findSetups, goodName, reason, server, type Setup } from "@/lib/account";
import { say } from "@/lib/format";
import { ROUTES, type Lang } from "@/lib/site";

type State = { is: "loading" } | { is: "out" } | { is: "offline" } | { is: "in"; user: User; name: string | null; setups: Setup[] };

export function Account({ lang }: { lang: Lang }) {
  const t = say(lang);
  const [state, setState] = useState<State>({ is: "loading" });
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [typed, setTyped] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  const texts = {
    taken: t("Esse nome já é de outra pessoa. Tente outro.", "Someone already has this name. Try another."),
    invalid: t("Esse nome não pode ser usado. Tente outro.", "This name cannot be used. Try another."),
    signedOut: t("Sua entrada expirou. Entre de novo.", "Your sign-in expired. Please sign in again."),
    offline: t("Não consegui falar com o servidor. Confira a internet e tente de novo.", "I could not reach the server. Check your connection and try again."),
    other: t("Algo deu errado no servidor. Tente de novo daqui a pouco.", "Something went wrong on the server. Try again in a while."),
  };

  const load = useCallback(async () => {
    try {
      const s = await server();
      const { data } = await s.auth.getUser();
      if (!data.user) return setState({ is: "out" });
      const account = await s.rpc("my_account").maybeSingle<{ username: string | null }>();
      if (account.error) throw account.error;
      const username = account.data?.username ?? null;
      setState({ is: "in", user: data.user, name: username, setups: username ? await findSetups({ mine: true, sort: "new" }) : [] });
    } catch (error) {
      console.warn("account", error);
      setState({ is: "offline" });
    }
  }, []);

  useEffect(() => {
    // Google sends a refused sign-in back with the reason in the address.
    const back = new URLSearchParams(location.search);
    const refused = back.get("error");
    if (refused) history.replaceState(null, "", location.pathname);
    let off = () => {};
    let gone = false;
    void server()
      .then(async (s) => {
        const { data } = s.auth.onAuthStateChange((event) => {
          if (event === "SIGNED_OUT") setState({ is: "out" });
        });
        if (gone) return data.subscription.unsubscribe();
        off = () => data.subscription.unsubscribe();
        await load();
        if (refused && !gone) setProblem(refused === "access_denied" ? "denied" : "other");
      })
      .catch(() => setState({ is: "offline" }));
    return () => {
      gone = true;
      off();
    };
  }, [load]);

  const act = async (work: () => PromiseLike<{ error: unknown }>, then?: () => void | Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      const { error } = await work();
      if (error) throw error;
      await then?.();
    } catch (error) {
      setProblem(reason(error));
    } finally {
      setBusy(false);
    }
  };

  const signIn = () =>
    act(async () => (await server()).auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: "select_account" } } }));

  const alert = problem && (
    <p className="problem" role="alert">
      {problem === "denied" ? t("Você cancelou a entrada no Google.", "You cancelled the Google sign-in.") : texts[problem as keyof typeof texts]}
    </p>
  );

  if (state.is === "loading") return <p role="status">{t("Abrindo sua conta…", "Opening your account…")}</p>;
  if (state.is === "offline")
    return (
      <div className="card">
        <p>{texts.offline}</p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setState({ is: "loading" });
            void load();
          }}
        >
          {t("Tentar de novo", "Try again")}
        </button>
      </div>
    );

  if (state.is === "out")
    return (
      <>
        <div className="card">
          <h2>{t("Entrar ou criar conta", "Sign in or create an account")}</h2>
          <p>{t("É o mesmo botão para as duas coisas. A conta é grátis, vale no site e no programa, e você entra com o Google, sem senha nova.", "The same button does both. The account is free, works here and in the app, and you sign in with Google, with no new password.")}</p>
          <button type="button" className="button big google" disabled={busy} onClick={() => void signIn()}>
            <svg viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            {t("Continuar com o Google", "Continue with Google")}
          </button>
          {alert}
          <p className="note">
            {t("Recebemos do Google só seu nome, e-mail e foto. ", "From Google we get only your name, email and picture. ")}
            <Link href={ROUTES.privacy[lang]}>{t("Como guardamos isso", "How we keep them")}</Link>
          </p>
        </div>
        <div className="card">
          <h2>{t("Para que serve", "What it is for")}</h2>
          <p>{t("Publicar os ajustes da sua impressora para outras pessoas usarem, curtir os que funcionaram e avisar quando um for ruim. Para fatiar e imprimir você não precisa de conta.", "Publishing your printer's settings for others to use, liking the ones that worked and reporting bad ones. You do not need an account to slice and print.")}</p>
        </div>
      </>
    );

  const { user, setups } = state;
  const picture = text(user.user_metadata.avatar_url);
  const full = text(user.user_metadata.full_name) || user.email || "";
  return (
    <>
      <div className="card">
        <div className="who">
          {picture.startsWith("https://lh3.googleusercontent.com/") ? (
             
            <img src={picture} alt="" width={64} height={64} referrerPolicy="no-referrer" />
          ) : (
            <i aria-hidden="true">{full.slice(0, 1).toUpperCase()}</i>
          )}
          <div>
            <h2>{state.name ? `@${state.name}` : full}</h2>
            <p>{user.email}</p>
          </div>
        </div>
        <button type="button" className="button quiet" disabled={busy} onClick={() => void act(async () => (await server()).auth.signOut({ scope: "local" }))}>
          {t("Sair deste navegador", "Sign out of this browser")}
        </button>
        {alert}
      </div>

      {state.name === null && (
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            if (!goodName(name)) return setProblem("invalid");
            void act(async () => (await server()).from("profiles").insert({ username: name }), load);
          }}
        >
          <h2>{t("Escolha seu nome público", "Choose your public name")}</h2>
          <p>{t("É ele que aparece nos ajustes que você publicar. Não dá para trocar depois. De 3 a 24 letras minúsculas, números ou hífen.", "It shows on the settings you publish and cannot be changed later. 3 to 24 lowercase letters, numbers or hyphens.")}</p>
          <div className="name-form">
            <label className="field">
              <span aria-hidden="true">@</span>
              <span className="sr">{t("Nome público", "Public name")}</span>
              <input value={name} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={24} onChange={(e) => setName(e.target.value.toLowerCase().replace(/[\s_]+/g, "-"))} />
            </label>
            <button className="button" disabled={busy || !goodName(name)}>
              {t("Usar este nome", "Use this name")}
            </button>
          </div>
        </form>
      )}

      <div className="card">
        <h2>{t("O que você publicou", "What you published")}</h2>
        {setups.length ? (
          <ul className="list">
            {setups.map((s) => (
              <li key={s.id}>
                <span>
                  <strong>{s.name}</strong>
                  <br />
                  {s.printer} · {s.likes} {s.likes === 1 ? t("curtida", "like") : t("curtidas", "likes")}
                  {s.hidden && ` · ${t("escondido pela moderação", "hidden by moderators")}`}
                </span>
                <button
                  type="button"
                  className="button quiet small"
                  disabled={busy}
                  aria-label={t(`Tirar do ar: ${s.name}`, `Take down: ${s.name}`)}
                  onClick={() => confirm(t(`Tirar “${s.name}” do ar?`, `Take “${s.name}” down?`)) && void act(async () => (await server()).from("shared_settings").delete().eq("id", s.id), load)}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("Nada ainda. No programa, abra a aba Comunidade e clique em publicar para mostrar o melhor ajuste da sua impressora.", "Nothing yet. In the app, open the Community tab and publish the best settings of your printer.")}</p>
        )}
      </div>

      <div className="card">
        <h2>{t("Apagar a conta", "Delete the account")}</h2>
        <p>{t("Apaga na hora sua conta, seu nome público e tudo o que você publicou. Não tem volta. Seus projetos ficam no seu computador.", "Erases your account, your public name and everything you published, right away. It cannot be undone. Your projects stay on your computer.")}</p>
        <button type="button" className="button quiet" onClick={() => dialog.current?.showModal()}>
          {t("Apagar minha conta", "Delete my account")}
        </button>
      </div>
      <dialog ref={dialog} className="confirm" aria-labelledby="delete-title">
        <h2 id="delete-title" style={{ fontSize: "1.6rem" }}>
          {t("Apagar tudo mesmo?", "Really delete everything?")}
        </h2>
        <label style={{ display: "grid", gap: "0.5rem" }}>
          {t("Escreva APAGAR para confirmar.", "Type DELETE to confirm.")}
          <span className="field" style={{ background: "var(--page)" }}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </span>
        </label>
        {alert}
        <div className="actions">
          <button
            type="button"
            className="button danger"
            disabled={busy || typed.trim().toUpperCase() !== t("APAGAR", "DELETE")}
            onClick={() =>
              void act(async () => (await server()).rpc("delete_my_account"), async () => {
                dialog.current?.close();
                await (await server()).auth.signOut({ scope: "local" });
                setState({ is: "out" });
              })
            }
          >
            {t("Apagar", "Delete")}
          </button>
          <button type="button" className="button quiet" onClick={() => dialog.current?.close()}>
            {t("Ficar", "Keep it")}
          </button>
        </div>
      </dialog>
    </>
  );
}

const text = (v: unknown) => (typeof v === "string" ? v : "");
