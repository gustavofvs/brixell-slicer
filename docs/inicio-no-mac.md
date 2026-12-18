# Prompt para começar no Mac

Abra o Claude (aba Code) no Mac, crie uma sessão nova numa pasta vazia (ex.: `~/Developer`) e cole:

---

Vamos desenvolver o **Brixell Slicer** neste Mac. O macOS é a plataforma principal do projeto.

1. Clone `https://github.com/gustavofvs/brixell-slicer` em `~/Developer/brixell-slicer` e trabalhe nessa pasta.
2. Leia `AGENTS.md`, `docs/plano-mestre.md` e a skill `brixell-convencoes` antes de qualquer coisa.
3. Confira o ambiente do Mac e me mostre o que falta, **antes de instalar**:
   - Xcode Command Line Tools
   - Homebrew
   - Rust (rustup) com os alvos `aarch64-apple-darwin` e `x86_64-apple-darwin`
   - Node LTS e pnpm
   - OrcaSlicer em `/Applications`
   - GitHub CLI logado
4. Depois comece o **Bloco 0 (Fundação)** do plano, numa branch `bloco-0/fundacao` com pull request:
   - monorepo (Cargo workspace + pnpm);
   - app Tauri 2 + React abrindo uma janela;
   - CI em macOS e Windows;
   - empacotamento sem conta Apple (assinatura ad-hoc, skill `brixell-plataformas`);
   - updater com chave própria.

Fale comigo em português, curto, explicando o porquê das decisões.
