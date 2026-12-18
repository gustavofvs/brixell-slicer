# Brixell Slicer

Fatiador 3D + controle de impressoras + fábrica + ERP + marketplaces + IA via MCP. macOS (principal) e Windows.

- Plano do produto: `docs/plano-mestre.md`. Leia antes de qualquer tarefa grande.
- Convenções e mapa de skills: `.claude/skills/brixell-convencoes/SKILL.md` (cópia em `.agents/skills` para Codex e Gemini).
- macOS + Windows, CI e distribuição: `.claude/skills/brixell-plataformas/SKILL.md`.
- Fale com o Gustavo em português, curto, explicando o porquê. Ele está aprendendo Rust e Tauri.
- Produto final, não MVP: cada bloco entra completo.
- Commits pequenos direto na `main` (decisão D7 em `docs/decisoes.md`). Autor: Gustavo; Claude como coautor. O CI roda em cada push.
- O código é escrito na nuvem; o Mac do Gustavo é só para testes. Quando precisar testar no macOS, diga o que rodar.
- Comandos: `pnpm install`, `pnpm dev` (abre o app), `pnpm test`, `pnpm lint`, `pnpm typecheck`, `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`.
