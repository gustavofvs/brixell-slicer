# Decisões

Registro curto das decisões do projeto: o que foi decidido, por quê e o que fica de fora.
A mais nova fica embaixo. Para mudar uma decisão, escreva uma nova que substitui a antiga.

## D1 — Monorepo com Cargo workspace e pnpm (2026-12-18)
- **Decisão:** um repositório só. Rust em `crates/*` e `apps/desktop/src-tauri` (workspace Cargo), JavaScript em `apps/*` e `packages/*` (workspace pnpm).
- **Por quê:** app, agente, MCP e web dividem tipos e regras. Um repositório deixa uma mudança atravessar tudo num commit só e o CI testa o conjunto.
- **Versão:** a versão do app mora só em `Cargo.toml` (`workspace.package.version`). O Tauri lê de lá.

## D2 — Nome do produto em dois arquivos, conferido por teste (2026-12-18)
- **Decisão:** o nome mora em `crates/core/src/product.rs` e `apps/desktop/src/config/product.ts`. O `tauri.conf.json` precisa repetir (o sistema lê na hora de empacotar), então um teste em Rust e outro em TypeScript falham se os três divergirem.

## D3 — Distribuição sem conta paga (2026-12-18)
- **Decisão:** macOS com `.dmg` universal e assinatura ad-hoc; Windows com instalador NSIS sem assinatura. Substitui a linha "assinado e notarizado" do plano, que fica para quando o app der retorno.
- **Por quê:** a conta Apple custa US$ 99/ano e o certificado do Windows também é pago. A assinatura ad-hoc é grátis e basta para o app abrir em Apple Silicon.
- **Custo:** na primeira abertura o usuário passa por "Abrir Mesmo Assim" (Mac) ou "Executar assim mesmo" (Windows). O passo a passo está em `docs/instalar.md`.

## D4 — Só NSIS no Windows, sem MSI (2026-12-18)
- **Decisão:** gerar só o instalador NSIS (`.exe`).
- **Por quê:** instala por usuário, sem pedir administrador, e é o formato que o updater usa no Windows. MSI só faz sentido para empresas que distribuem por política de TI; entra se alguém pedir.

## D5 — Updater com chave própria (minisign) (2026-12-18)
- **Decisão:** o Tauri Updater confere cada atualização com uma chave nossa. A pública está no `tauri.conf.json`; a privada fica só no Mac do Gustavo (com cópia de segurança) e no segredo `TAURI_SIGNING_PRIVATE_KEY` do GitHub.
- **Por quê:** sem a assinatura, qualquer um que interceptasse o download poderia trocar o app. A chave é grátis e não depende da Apple.
- **Atenção:** perder a chave privada significa que os apps instalados não aceitam mais atualizações. Guarde a cópia.
- **Onde busca:** `https://github.com/gustavofvs/brixell-slicer/releases/latest/download/latest.json`. Só funciona com o repositório público (ver pendência P1).

## D6 — CI em macOS e Windows em todo push e pull request (2026-12-18)
- **Decisão:** cada push na `main` roda lint, tipos, testes (front e Rust) e gera o app nos dois sistemas. O build fica disponível como artefato por 7 dias para testar no Mac.
- **Por quê:** o código é escrito na nuvem e o Mac é só para testes. O CI é quem garante que compila nos dois sistemas antes de alguém instalar.

## D7 — Trabalho direto na `main` (2026-12-18)
- **Decisão:** a pedido do Gustavo, commits pequenos direto na `main`, sem branch nem pull request. Autor: Gustavo; Claude como coautor.
- **Por quê:** evita abrir PR para cada mudança básica. O CI continua rodando em cada push, então um commit quebrado aparece na hora.
- Substitui a regra "branches `bloco-N/...` e PR para tudo" do `AGENTS.md`.

## D8 — Papéis no bloco 0, plugins no bloco 10 (2026-12-18)
- **Papéis (admin, suporte, usuário):** entram com o login e o schema base, porque mudar depois obrigaria refazer as regras de acesso de todas as tabelas. Detalhes no plano, §4.11.
- **Plugins por conta:** entram depois dos blocos 4 e 7, quando existe o que o plugin usar (pedidos, produtos, impressoras, IA) e a API pode ficar estável. Rodam em WebAssembly isolado, com permissões aceitas na instalação. Detalhes no plano, §4.12.

## D9 — Motor de fatiamento próprio em Rust, com o Orca como ponte (2026-12-18)
- **Decisão (Gustavo):** o fatiador terá motor próprio em Rust, extremamente rápido e leve em qualquer PC, com interface limpa e cada opção explicada. Aproveita as ideias, funções e lógica que dão certo no OrcaSlicer, reimplementadas do nosso jeito, **sem copiar código**.
- **Como:** o Orca CLI fica como ponte atrás da interface `SlicerEngine`. O motor Brixell é construído em fases (bloco 1B) e substitui o Orca perfil por perfil quando empata ou ganha num banco de testes fixo. Quando cobre tudo, o Orca sai.
- **Por quê a ponte:** um fatiador completo leva anos. Com a ponte, impressora, pedidos e fábrica não esperam o motor ficar pronto.
- **Confirmado** pelo Gustavo em 2026-12-18: Orca como ponte, motor próprio depois.

## D10 — Geometria 2D do motor com `i_overlay` (2026-12-18)
- **Decisão:** as operações de polígonos do motor Brixell (união, diferença, interseção e offset das paredes) usam a biblioteca `i_overlay`, em Rust puro, com coordenadas inteiras em micrômetros.
- **Por quê:** é rápida, não precisa de compilador C++ no Mac nem no Windows e dá o mesmo resultado em qualquer computador. O Orca usa o Clipper (C++) para o mesmo papel. O resto do motor (corte das camadas, preenchimento, ordem, tempo, G-code) é código nosso.

## D11 — Hub de modelos 3D com `brixell-catalog`, token embutido do Brixell e proxy em Rust (2026-12-18)
- **Decisão:** toda a comunicação com a API REST do Thingiverse (`App Token` somente leitura do próprio Brixell), cache em disco, fila de download em streaming, parser de configurações e biblioteca local-first vivem na crate `crates/catalog`. O token nunca fica no código: entra na compilação pelo segredo `THINGIVERSE_APP_TOKEN` do GitHub (ou pelo `.env` local, fora do git), sem configuração por usuário final e sem `keyring`, e todas as miniaturas e arquivos trafegam do Rust para a UI via IPC binário/arquivo local.
- **Por quê:** preserva a CSP estrita da janela Tauri (`img-src 'self' data: blob:; connect-src 'self' ipc: http://ipc.localhost`), impede exposição do token no front-end, evita fricção para o usuário final, funciona offline com cache e desacopla o provedor de modelos da UI e do motor de geometria.

## D12 — Motor Brixell é o padrão do fatiador (2026-12-18)
- **Decisão:** o app fatia com o motor Brixell por padrão. `BRIXELL_ENGINE=orca` força o OrcaSlicer ou o Anycubic Slicer Next. Se o Brixell recusar um trabalho que ainda não sabe fazer, o app tenta o Orca instalado.
- **Por quê:** nos 9 perfis da Kobra 4, o Brixell fica a até 3% do Anycubic em tempo e gramas e fatia de 14 a 70 vezes mais rápido. O Gustavo escolheu trocar já, antes do teste de impressão real.

## D13 — Impressão pela nuvem Anycubic com o login do site oficial (2026-12-19)
- **Decisão:** o app envia o G-code à Kobra 4 pela nuvem Anycubic (crate `brixell-anycubic-cloud`). O usuário entra na página oficial da Anycubic numa janela do app; o app só guarda o token da sessão do site, no chaveiro do sistema. As chamadas imitam o site da Anycubic Cloud: mesmo app id, chave pública do site e assinatura MD5. Status por consulta HTTP a cada 10 s, sem MQTT.
- **Por quê:** a Kobra do Gustavo está no modo nuvem e ele precisa imprimir pelo fatiador. A Anycubic não tem API oficial; esse é o caminho de todos os projetos da comunidade. O app id e a chave do site são enviados pelo navegador de qualquer pessoa que abre o site, não são segredo da Anycubic. **Não** usamos o certificado nem o token do Anycubic Slicer Next (isso seria extrair credencial privada). Se a Anycubic trocar os valores, `BRIXELL_ANYCUBIC_APP_ID`, `BRIXELL_ANYCUBIC_APP_KEY` e `BRIXELL_ANYCUBIC_APP_VERSION` trocam sem novo build.
- **Risco:** a Anycubic pode mudar o site ou bloquear clientes de fora. O app mostra o erro e o driver tem testes com um servidor falso.

## Pendências
- **P1 — Repositório público?** O app instalado não consegue baixar atualizações de releases de um repositório privado. Opções: deixar o repositório público (o código já é AGPL) ou hospedar as releases em outro lugar. Decidir antes da primeira versão para outras pessoas.
- **P2 — Nuvem (Supabase, login, schema):** parte do bloco 0 adiada enquanto não usamos serviços externos.
