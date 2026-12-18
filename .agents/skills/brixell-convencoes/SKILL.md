---
name: brixell-convencoes
description: Convenções do projeto Brixell Slicer e mapa de qual skill usar em cada tarefa. Leia no início de qualquer tarefa de código, arquitetura, revisão ou documentação neste repositório.
---

# Convenções do Brixell Slicer

Referência do produto: `docs/plano-mestre.md`. Decisões: `docs/decisoes.md`.

## Regras fixas

- **Idioma:** fale com o Gustavo em português, curto e claro. Ele está aprendendo Rust e Tauri: explique o *porquê* de cada decisão em uma ou duas frases. Código, nomes de variáveis e commits em inglês; textos da interface em português (com i18n preparado).
- **Nome do produto:** "Brixell Slicer" mora **só** em `apps/desktop/src/config/product.ts` e `crates/core/src/product.rs`. Nunca escreva o nome solto em outro lugar do código.
- **Produto final, não MVP:** entregue cada bloco do plano completo (estados de erro, vazio e carregando, testes, acessibilidade), nunca um esqueleto "para depois".
- **macOS e Windows:** toda mudança precisa funcionar nos dois. Veja a skill `brixell-plataformas`.
- **Git:** commits pequenos direto na `main` (decisão D7), no padrão Conventional Commits. Autor: Gustavo; Claude como coautor. O CI em macOS e Windows roda em cada push.
- **Licença:** AGPL-3.0. O motor Brixell (Rust) pode portar algoritmos do OrcaSlicer, PrusaSlicer e Slic3r (AGPL): cada arquivo portado diz a origem e mantém os créditos. Enquanto for ponte, o Orca é chamado como executável. Perfis da Anycubic mantêm os créditos.
- **Segredos:** tokens de marketplace só no servidor (Supabase, criptografados). No desktop, credenciais vão no `keyring`. Nunca em `.env` commitado, nunca no front-end.
- **Anycubic:** não extraia nem distribua certificados, chaves ou firmware da Anycubic. O driver LAN usa só o que a impressora expõe para o dono.
- **Tokens:** responda curto, não releia arquivos que já leu, use subagentes só quando pedirem.

## Qual skill usar

| Tarefa | Skills |
|---|---|
| Rust (crates, agente, drivers) | `rust-best-practices` |
| Tauri (comandos, IPC, permissões, build) | `tauri-v2`, `brixell-plataformas` |
| React no desktop e na web | `vercel-react-best-practices`, `vercel-composition-patterns` |
| Design de tela nova ou redesenho | `impeccable`, `design-taste-frontend`, `web-design-guidelines` |
| Textos da interface | `taste-copywriting` |
| Animação e microinteração | skills do Emil (`review-animations`, `improve-animations`, `find-animation-opportunities`, `animation-performance`...) |
| Escolher biblioteca de UI | `pick-ui-library` |
| Pesquisa de padrão de UI antes de construir | `ui-research`, `prototype` |
| Banco, RLS, migrações, Edge Functions | `supabase`, `supabase-postgres-best-practices` |
| API entre app, agente e nuvem | `api-and-interface-design` |
| Servidor MCP | `mcp-builder`, `skills/brixell-economia-tokens` |
| Segurança (antes de cada PR com auth, tokens, rede ou webhooks) | `security-and-hardening`, `security-review` |
| Performance | `performance-optimization`, `core-web-vitals` |
| Testes | `test-driven-development`, `webapp-testing` |
| CI, release, atualização | `ci-cd-and-automation`, `brixell-plataformas` |
| Logs, métricas, erros em produção | `observability-and-instrumentation` |
| Acessibilidade | `accessibility-engineering` |
| Revisão de código | `code-review-and-quality` |
| Bug difícil | `debugging-and-error-recovery` |
| Decisões e documentação | `documentation-and-adrs` (registre em `docs/decisoes.md`) |
| Git e versões | `git-workflow-and-versioning` |
| Lançamento de versão | `shipping-and-launch` |
| Site do Brixell: SEO e aparecer no Google | `brixell-google-ranking` (ela chama `seo-audit`, `seo`, `ai-seo`, `schema`, `programmatic-seo`, `site-architecture`, `link-building`, `web-quality-audit`) |
| Anúncios nos marketplaces (IA do app) | `skills/brixell-seo-marketplace` |
