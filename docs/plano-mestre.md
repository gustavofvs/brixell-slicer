# Brixell Slicer — Plano mestre do produto final

> Versão 2 (dezembro de 2026). Substitui a visão da "Apresentação do projeto", que tratava só do fatiador.
> Nome do produto: **Brixell Slicer**. O nome mora só em `apps/desktop/src/config/product.ts` e `crates/core/src/product.rs`.

---

## 1. Visão

Um sistema só para quem vive de impressão 3D: **fatiador + controle de impressoras + fábrica + ERP + lojas + IA**.

O pedido cai na Shopee, no Mercado Livre ou no TikTok Shop. O sistema sabe qual arquivo, perfil, cor e impressora usar, monta a placa e manda imprimir. Você acompanha tudo do navegador ou do celular. No fim, a peça sai com etiqueta e nota, e o lucro real daquele pedido já está calculado.

**Meta de integração:** controlar a Kobra 4 Combo (com ACE) **melhor que o próprio Anycubic Slicer Next**. Ele só envia o arquivo e mostra o progresso. Nós ligamos a impressora ao pedido, ao estoque de filamento, ao custo e à loja.

## 2. Princípios

1. **Local primeiro.** A impressora é controlada pela rede da oficina (modo LAN). A nuvem serve para enxergar de fora, não para a impressora funcionar.
2. **Uma fonte da verdade.** Produto, arquivo, perfil, custo e anúncio são o mesmo registro. Mudou o perfil? Muda o tempo, o custo e o preço sugerido.
3. **A IA usa ferramentas, não adivinha.** A IA nunca inventa número. Ela chama ferramentas do sistema (fatiar, medir, calcular) e trabalha em cima do resultado.
4. **Traga sua IA.** O sistema não paga IA por você. Ele se conecta à CLI que você já usa (Claude Code, Codex/ChatGPT, Antigravity/Gemini CLI) via **MCP**.
5. **Nada de mentira na loja.** Foto e descrição sempre batem com a peça real (cor, tamanho, acabamento). Isso evita devolução e punição dos marketplaces.
6. **macOS e Windows de primeira classe.** O macOS é a plataforma principal; o Windows tem exatamente os mesmos recursos. Trocar de computador no meio do trabalho tem que ser invisível (§4.9).
7. **IA econômica.** Cada token gasto na sua CLI precisa valer a pena: as ferramentas devolvem resumos, e a skill de economia (§4.8) ensina a IA a trabalhar assim.

## 3. Arquitetura

```
┌──────────────────────────── PC da oficina ────────────────────────────┐
│                                                                       │
│  App desktop (Tauri 2 + React)                                        │
│   ├─ Fatiador (motor Brixell em Rust; Orca CLI como ponte) + 3D próprio│
│   ├─ Agente local (Rust, roda em segundo plano / bandeja)             │
│   │    ├─ Drivers de impressora: Anycubic LAN, Moonraker, Bambu, ...  │
│   │    ├─ Fila de impressão local (funciona offline)                  │
│   │    └─ Sincroniza com a nuvem (status, câmera, eventos)            │
│   └─ Servidor MCP  ◄── Claude Code / Codex / Antigravity (Gemini CLI) │
│                                                                       │
│        │ MQTT/HTTP (LAN)                                              │
│        ▼                                                              │
│   Kobra 4 Combo + ACE  ·  outras impressoras                          │
└───────────────┬───────────────────────────────────────────────────────┘
                │ HTTPS + Realtime (WebSocket)
┌───────────────▼──────────────── Nuvem ────────────────────────────────┐
│  Supabase: Postgres + Auth + Storage (3MF, fotos) + Realtime          │
│  API / workers (Next.js + funções agendadas)                          │
│   ├─ Webhooks: Shopee, Mercado Livre, TikTok Shop                     │
│   ├─ Sincronização de estoque, preço e anúncios                       │
│   ├─ Emissão de NF-e e etiquetas                                      │
│   └─ Notificações (Telegram / WhatsApp / push)                        │
│                                                                       │
│  Painel web (Next.js, PWA): ERP + fábrica + acompanhamento ao vivo    │
└───────────────────────────────────────────────────────────────────────┘
```

### O que roda onde (web limitado × desktop completo)

| Função | Web / celular | Desktop |
|---|---|---|
| Ver pedidos, fila, estoque, financeiro | ✅ | ✅ |
| Acompanhar impressão, câmera, pausar/cancelar | ✅ (via agente) | ✅ |
| Aprovar pedido para produção | ✅ | ✅ |
| Fatiar, editar peça, pintar cores | ❌ | ✅ |
| Recursos de IA (fatiar, criar produto, imagens) | ❌ (só vê o resultado) | ✅ via CLI conectada |
| Funcionar sem internet | ❌ | ✅ (sincroniza depois) |

A web fica "limitada" por design: o que pesa (fatiamento, IA, controle direto da impressora) roda no PC.

## 4. Módulos

### 4.1 Fatiador

- **Todas as funções do Orca, do Bambu Studio e do Anycubic Slicer Next**, nos mesmos lugares (abas e atalhos do Orca), com visual e animações próprios. A lista completa, com o que já está pronto, fica em [funcoes-fatiador.md](funcoes-fatiador.md).
- **Motor próprio em Rust ("motor Brixell"), extremamente rápido e leve em qualquer PC.** É a meta final do fatiador (decisão D9).
  - Rápido: cada camada é fatiada em paralelo em todos os núcleos (rayon), geometria em Rust puro, sem cópias desnecessárias, com cache por hash (mesma peça + mesmo perfil = resultado instantâneo).
  - Leve: um executável só, dentro do app, sem instalar nada à parte; roda bem em notebook simples. Pré-visualização do G-code na GPU, só das camadas visíveis.
  - **Código nosso, ideias aproveitadas.** Não copiamos código do OrcaSlicer. Estudamos o que dá certo nele (e no PrusaSlicer, Cura e em artigos sobre fatiamento): as funções, a lógica e os esquemas que funcionam, e reimplementamos do nosso jeito em Rust, pensando em velocidade desde o início.
- **Ponte: OrcaSlicer pela linha de comando** enquanto o motor Brixell não cobre um recurso. Os dois ficam atrás da mesma interface (`SlicerEngine` em `crates/core`), então a tela e o resto do app não sabem qual motor fatiou.
  - O motor Brixell substitui o Orca **perfil por perfil e recurso por recurso**, só quando empata ou ganha num banco de testes fixo (peças de referência da Kobra 4 Combo): tempo, gramas, rotas, e impressão real de conferência.
  - Quando cobrir tudo, o Orca sai e deixa de ser preciso instalá-lo.
- **Interface limpa e explicada:** modo simples (material, qualidade, resistência, suporte sim/não) e modo avançado. Cada opção tem uma frase curta dizendo o que faz, quando mexer e o efeito em tempo, material e resistência, com uma ilustração quando ajuda. Valores fora do normal ganham um aviso explicando o risco.
- Visualização 3D própria (react-three-fiber): mesa da Kobra 4 Combo, girar, escalar, cortar, várias peças por placa.
- **Perfis da Kobra 4 Combo** vindos do Anycubic Slicer Next (AGPL-3.0), mais perfis próprios do Brixell por material.
- **Mapa do ACE:** cada parte/cor do modelo é ligada a um slot do ACE. O app lê quais filamentos estão carregados agora e avisa se falta cor.
- Pintura multicor simples (por objeto e por face).
- Pré-visualização do G-code por camada, com tempo e troca de cor.
- **Custo real no fatiamento:** filamento (preço do rolo cadastrado), purga do ACE, energia (kWh), desgaste da máquina, taxa de falha histórica. Mostra lado a lado o "preço mínimo" e o "preço sugerido" por canal.
- **Perfil por produto:** o produto lembra arquivo + perfil + cores + orientação. Fatiar de novo dá sempre o mesmo resultado.
- Fatiamento em lote: "fatie esses 30 produtos com o perfil novo de PLA".

### 4.2 Integração com a impressora (o diferencial)

**Driver Anycubic LAN** (prioridade 1, Kobra 4 Combo):
- A Kobra 4 tem **modo LAN** oficial: o Slicer Next envia trabalhos, acompanha progresso e câmera na rede local.
- A Anycubic **não documenta** esse protocolo. Projetos da comunidade mostraram que ele usa HTTP (porta 18910) e MQTT com TLS (porta 9883).
- Primeira tarefa da fase de integração: um **spike de pesquisa** na sua Kobra 4 Combo, com a firmware atual, para mapear:
  - status, progresso, temperaturas e camada atual;
  - enviar arquivo e começar a impressão;
  - pausar, retomar e cancelar;
  - slots do ACE (cor, material e, se existir, RFID e quantidade restante);
  - câmera e luz.
- Cuidados:
  - Ligar o modo LAN desliga a nuvem e o app da Anycubic, e há relatos de que tira a impressora da conta. Teste antes de depender disso.
  - Um dos projetos só funciona com o certificado TLS embutido no Slicer Next. **Não vamos extrair nem distribuir o certificado da Anycubic**: o caminho é a credencial que a própria impressora fornece pela API HTTP local. Se não houver caminho limpo, ficamos com o modo nuvem e com o envio de G-code.
  - Firmware nova pode quebrar o driver. Por isso o driver vai ter testes gravados (respostas reais da impressora) e uma tela de diagnóstico.

**Como o Slicer Next e a comunidade conectam (pesquisa de 2026-12-18):**

A Kobra 4 Combo tem **dois modos exclusivos**, escolhidos no painel (Configurações → Rede → Modo LAN). Ligado um, o outro para.

*Modo local (LAN), sem conta:*
- **Descoberta:** não há broadcast documentado. O app pergunta `GET http://<ip>:18910/info` (HTTP, sem senha). Para achar o IP: varrer a sub-rede nessa porta, olhar mDNS e o prefixo de MAC `A4:E8:8D`, ou o usuário digita o IP.
- **Resposta do `/info`:** `ctrlType` (`lan` ou `cloud`), `modelId`, `modelName`, `deviceType`, `token` (32 caracteres), `ctrlInfoUrl` e `fileUploadurl`. Com `ctrlType: cloud` a impressora não entrega credencial.
- **Autenticação:** assinatura MD5 com a primeira metade do `token` (`POST ctrlInfoUrl?ts=&nonce=&sign=&did=`). A resposta vem cifrada em AES-128-CBC com a segunda metade e traz `broker` (`mqtts://<ip>:9883`), usuário, senha e `deviceId`. As credenciais mudam quando a impressora reinicia, então não guardamos. **Não precisa do certificado do Slicer Next:** cada impressora tem certificado próprio autoassinado, que o app fixa (pin) na primeira conexão em vez de desligar a verificação.
- **MQTT:** assinar `anycubic/anycubicCloud/v1/printer/public/<modelId>/<deviceId>/#` e publicar em `anycubic/anycubicCloud/v1/web/printer/<modelId>/<deviceId>/<tipo>`. Envelope `type`, `action`, `msgid`, `code`, `data`. A impressora só responde a consultas: pedir tudo ao conectar e a cada ~15 s.
- **Status:** `info` (estado, temperaturas, ventoinhas) e `project` (`task_id`, progresso, camada atual/total, tempo restante, `print_status`).
- **ACE:** `multiColorBox` / `getInfo` devolve cada slot com material, cor RGB, `status` e `edit_status` (0 = RFID, 1 = manual, 2 = vazio), mais secagem.
- **Enviar G-code:** upload HTTP para `fileUploadurl` (`:18910/gcode_upload?s=...`) e depois `print` / `start` com o mapeamento de slots (`ams_settings`); sem ele a impressora recusa (erro 10115). Outra forma: `start` com `url`, `md5` e tamanho, e a impressora baixa do nosso app. O formato exato do upload só se confirma no spike.
- **Controle:** `print` / `pause`, `resume`, `stop` com `taskid`; temperatura, ventoinha e luz.
- **Câmera:** HTTP-FLV em `http://<ip>:18088/flv`, ligada com `video` / `startCapture`.
- **Confirmado pela comunidade:** Kobra S1, Kobra X e Kobra 3. Kobra 4 com ACE 2 Pro tem só relato de usuário. Por isso o spike na sua Combo continua sendo a primeira tarefa.
- **Referências** (só para ler; não copiamos código): `Nino6689/anycubic-lan` (docs/PROTOCOL.md), `chrisfore/anycubic_ha_local` (AGPL), `Nino6689/hass-anycubic` (GPL).

*Modo nuvem (conta Anycubic):*
- O Slicer Next entra com a conta e recebe um **token JWT (RS256, cerca de 90 dias)**. Com ele lista as impressoras da conta, sobe o arquivo para a nuvem, manda imprimir e recebe status por MQTT da nuvem. Câmera remota por WebRTC (Agora).
- A Anycubic **não publica essa API** e já tentou bloquear acesso de terceiros ao MQTT. Os projetos da comunidade dependem de copiar o token do Slicer Next ou do site, o que quebra a cada versão.
- **Decisão do Gustavo (2026-12-18): no bloco 2 entra só a nuvem** (exceção à regra de adiar APIs externas, porque hoje a impressora dele está no modo nuvem). O modo LAN fica para depois: a pesquisa acima fica guardada, e a impressora não deve ser posta em modo LAN até lá. O acesso será por login do próprio usuário na tela do app, nunca extraindo token de outro programa. Como a API não é pública, o bloco começa com um spike que mapeia login, lista de impressoras, upload, início de impressão e status, e o driver tem testes gravados para detectar quando a Anycubic mudar algo.

**Tarefa do bloco 2: conexão pela nuvem Anycubic (o modo local fica para depois)**

*Estado (2026-12-19):* login, lista de impressoras, slots do ACE, envio, acompanhamento, pausar, continuar e cancelar já estão no app (decisão D13). Falta o teste real na Kobra e as pausas por camada no G-code enviado.

No bloco 2 entram os passos 0, 1, 8 e 9, mais o painel, o imprimir e os testes (passos 5 a 7) feitos sobre a nuvem. O seletor já mostra "Local (mesma rede)" como "em breve". Os passos 2 a 4 (driver LAN) entram num bloco posterior.

0. **Spike da nuvem:** com a sua Kobra 4 Combo no modo nuvem (como está hoje), mapear login, lista de impressoras, upload, início, controle e status, gravando as respostas reais.
1. **Tela "Adicionar impressora"** (na tela inicial e no seletor do fatiador): escolher **Local (mesma rede)** ou **Nuvem Anycubic**, cada uma com uma frase explicando a diferença e o aviso de que o modo LAN desliga a nuvem.
2. **Local, descoberta:** varrer a sub-rede na porta 18910 e mostrar as impressoras achadas com nome, modelo e modo atual. Campo para digitar o IP à mão.
3. **Local, modo errado:** se o `/info` disser `cloud`, mostrar o passo a passo com imagem para ligar o modo LAN no painel e um botão "Tentar de novo".
4. **Local, conexão:** crate `crates/printer-anycubic` (Rust) com o handshake, MQTT com TLS fixado e reconexão. Implementa a interface `PrinterDriver`.
5. **Local, painel:** estado, temperaturas, progresso, camada, tempo, câmera e os 4 slots do ACE com cor e material reais (alimenta o mapa do ACE do fatiador).
6. **Local, imprimir:** botão "Enviar para a impressora" depois de fatiar, com o mapeamento de slot do ACE; pausar, retomar e cancelar com confirmação.
7. **Testes:** respostas reais gravadas no spike viram testes automáticos do driver; tela de diagnóstico mostra o que a impressora respondeu.
8. **Nuvem (no bloco 2):** login com a conta Anycubic na tela do app (token guardado no Keychain/Cofre do Windows), lista de impressoras da conta, envio do arquivo, mapeamento do ACE, início, pausa e cancelamento, e status ao vivo, atrás da mesma interface `PrinterDriver`. Se o login cair ou a Anycubic bloquear, o app avisa e sugere o modo LAN.
9. Cada impressora salva guarda o modo escolhido; o usuário troca de modo a qualquer momento em Configurações da impressora.

**O que fazemos que o Slicer Next não faz:**
- A impressão está ligada a um **pedido** e a um **produto**: ao terminar, o pedido avança sozinho para "embalar".
- **Estoque de filamento automático:** cada impressão baixa os gramas do rolo que estava naquele slot do ACE.
- **Fila inteligente:** quando a impressora fica livre, o app sugere (ou manda sozinho) o próximo trabalho que usa as cores já carregadas.
- **Avisos no celular:** terminou, falhou, filamento acabando, primeira camada pronta para conferir.
- **Histórico e rastreio:** qual impressora, qual rolo, quanto tempo, se deu falha. Isso alimenta a taxa de falha real de cada produto.
- **Detecção de falha pela câmera:** "espaguete", peça solta. A IA local olha um quadro a cada X minutos e pausa se tiver certeza.
- **Timelapse automático:** vira material de vídeo para o TikTok.
- **Várias impressoras (fazenda):** painel com todas, cada uma com seu driver.

**Outros drivers** (mesma interface `PrinterDriver` em Rust):
Moonraker/Klipper (Kobra com Rinkhals, Voron, Creality K1 com root), Bambu Lab (MQTT LAN), OctoPrint, Creality (WebSocket), e nuvem Anycubic como plano B.

### 4.3 Fábrica (produção)

- **Fila de produção** gerada pelos pedidos: cada item vira um "trabalho" com produto, cor e quantidade.
- **Agrupamento em placas:** junta itens de vários pedidos na mesma placa quando cabem (mesmo material e cores compatíveis com o ACE).
- **Planejamento:** ordena a fila pelo prazo de envio de cada marketplace, depois pela cor carregada (menos troca), depois pelo tempo.
- **Estoque de peças prontas:** os campeões de venda são impressos antes de vender. O sistema sugere quantos, pela média de vendas.
- **Controle de qualidade:** foto da peça pronta pelo celular, OK/refazer. Refazer volta para a fila com o motivo registrado.
- **Modo tablet da oficina:** tela grande com o que imprimir, o que embalar e o que despachar hoje. O QR code na etiqueta abre o pedido.

### 4.4 ERP

- **Pedidos multicanal** numa caixa só, com status unificado: novo → produção → imprimindo → embalar → enviado → entregue.
- **Produtos e SKUs** com variações (cor e tamanho). Cada SKU aponta para arquivo + perfil + cores.
- **Estoque:** peças prontas, filamentos (rolos com peso restante), embalagens e insumos (ímãs, parafusos, caixas).
- **Compras:** alerta de reposição de filamento pelo consumo dos últimos 30 dias.
- **Financeiro:** receita e taxas reais de cada canal (comissão, frete, cupons), custo de produção e **lucro real por pedido e por produto**. Fluxo de caixa simples.
- **Clientes:** histórico por comprador, recompra, problemas. Tratados conforme a LGPD (§8).
- **Expedição:** etiquetas dos marketplaces, lista de separação, declaração de conteúdo.
- **NF-e:** emissão por API de terceiros (por exemplo Focus NFe ou NFE.io), se/quando você tiver CNPJ que emita.
- **Relatórios:** mais vendidos, margem por produto, tempo de máquina por real ganho, taxa de falha, consumo de filamento.

### 4.5 Lojas (marketplaces)

| Canal | Pedidos | Criar/editar anúncio | Estoque/preço | Observação |
|---|---|---|---|---|
| Shopee (Open Platform) | Push/webhook + consulta | ✅ | ✅ | Precisa cadastrar app de desenvolvedor e autorizar a loja |
| Mercado Livre | Notificações `orders_v2` | ✅ | ✅ | OAuth, API bem documentada |
| TikTok Shop (Partner API) | Webhook | ✅ | ✅ | No Brasil desde 2025; app precisa ser aprovado como parceiro |
| Shopify / Nuvemshop | depois | depois | depois | Loja própria |

- **Sincronização de estoque entre canais:** vendeu na Shopee, baixa no ML e no TikTok.
- **Preço por canal:** calculado pela taxa de cada canal para manter a margem-alvo.
- **Perguntas e avaliações:** caixa única, com resposta sugerida pela IA (você aprova).
- Tokens das lojas guardados **criptografados** no servidor, nunca no app.

### 4.6 IA (desktop, via sua CLI)

O app desktop liga um **servidor MCP**. Você conecta Claude Code, Codex ou Antigravity/Gemini CLI uma vez, e eles passam a enxergar as ferramentas abaixo. Cada ação que publica ou gasta algo pede sua confirmação.

**Ferramentas MCP (primeira leva):**
`listar_pedidos`, `ver_fila`, `abrir_modelo`, `analisar_modelo` (medidas, volume, paredes finas, balanços), `fatiar`, `comparar_perfis`, `calcular_custo`, `criar_produto`, `gerar_textos_anuncio`, `renderizar_fotos`, `gerar_prompt_imagem`, `gerar_imagem`, `publicar_anuncio`, `status_impressoras`, `enviar_para_impressora`.

**Fatiamento com IA:**
- A IA analisa a peça, escolhe a orientação (menos suporte, mais resistência na direção certa), o perfil e o preenchimento conforme o uso ("chaveiro", "peça mecânica", "vaso").
- Fatia 2 ou 3 variações e escolhe pelo melhor tempo × qualidade × material. Mostra o porquê.
- Aprende com o seu histórico: peças que falharam com tal perfil.

**Criação de produto com IA:**
1. Você solta STL/3MF (ou um link do Printables/MakerWorld).
2. A IA confere a **licença** do modelo (uso comercial permitido?) e bloqueia se não for.
3. Fatia, mede, calcula custo e sugere preço por canal.
4. Escreve título com SEO de cada marketplace, descrição, ficha técnica, categoria e atributos obrigatórios.
5. Gera as fotos (§4.7).
6. Salva tudo no banco como rascunho. Você revisa e clica em "Publicar em: Shopee / ML / TikTok".

**Pesquisa de produto com IA:**
Busca tendências e concorrentes, cruza com o que já vende bem na sua loja e sugere o que modelar ou imprimir.

### 4.7 Imagens de produto (três modos, você escolhe)

1. **Render real (grátis, sempre fiel):** o app renderiza o modelo 3D num estúdio virtual com a **cor real do filamento**, iluminação de produto, fundo branco e ângulos padrão do marketplace (frente, 45°, detalhe, escala com a mão ou com uma moeda). Serve de base para os outros dois modos.
2. **Prompt pronto:** a IA escreve o prompt (cena, luz, estilo, proporção 1:1 ou 3:4), junto com o render de referência, para você colar no gerador que preferir.
3. **Geração automática:** com a sua chave (Gemini, OpenAI ou outro gerador configurado), o app gera a cena **usando o render como referência**. Assim a peça não muda de forma nem de cor, só o ambiente (mesa, sala, mão segurando).

Extras: capa com texto ("Kit 3 un.", medidas), padronização visual da loja e vídeo curto de produto. Um gerador de vídeo de produto pode virar uma ferramenta MCP.

### 4.8 Skill de economia de tokens

A IA roda na **sua** assinatura (Claude, ChatGPT, Gemini), então desperdício de token é dinheiro e limite de uso. A economia acontece em duas camadas.

**Camada 1: ferramentas MCP enxutas (no código do app)**
- **Resumo primeiro, detalhe sob pedido.** `listar_pedidos` devolve contagem e as 10 linhas mais urgentes. O resto só vem com `detalhe=true` ou paginação.
- **Nunca mandar arquivo bruto.** G-code, STL e 3MF ficam no disco. A IA recebe só as métricas (tempo, gramas, medidas, avisos), em JSON compacto.
- **Imagens em miniatura.** Render e câmera vão em resolução baixa por padrão. A versão grande só sai quando a tarefa precisa enxergar detalhe.
- **Cache por hash.** Fatiar a mesma peça com o mesmo perfil devolve o resultado salvo, sem refazer nem reexplicar.
- **Ferramentas "de lote".** `criar_produtos_em_lote` faz 20 produtos numa chamada, em vez de 20 conversas.
- **Contexto do negócio num lugar só.** Tom de voz da marca, margens e regras de cada canal ficam num recurso MCP curto (`brixell://contexto`), lido uma vez por sessão, em vez de repetido em todo pedido.
- **Contador de gasto.** Cada tarefa da IA registra as chamadas e o tamanho das respostas em `tarefas_ia`. O painel mostra quais fluxos gastam mais.

**Camada 2: a skill `brixell-economia-tokens` (instruções para a CLI)**
- Vem instalada junto com a conexão MCP, no formato de skill (`SKILL.md`), que o Claude Code lê nativamente. Para Codex e Gemini/Antigravity, o mesmo texto vai no arquivo de instruções de cada um (`AGENTS.md` / `GEMINI.md`).
- Ensina a IA a:
  - usar as ferramentas de resumo antes de pedir detalhe;
  - preferir as ferramentas de lote;
  - não reler o que já tem;
  - responder curto;
  - usar modelo barato para tarefas mecânicas (classificar pedido, preencher atributo) e o modelo forte só para criação e decisão.
- Tem o **modo econômico** (padrão) e o **modo caprichado** (criação de produto premium, mais variações). Você troca na interface.
- Arquivo: `skills/brixell-economia-tokens/SKILL.md`.

### 4.9 macOS + Windows: integração perfeita

**Um código, dois sistemas**
- Tauri 2 compila nativo para macOS (binário **universal**: Apple Silicon + Intel) e Windows (x64, ARM64 depois). A interface React é a mesma.
- Caminhos, atalhos e menus passam por uma camada de plataforma: `Cmd` no Mac e `Ctrl` no Windows, menu na barra do macOS, bandeja no Windows / ícone na barra de menus no Mac.
- Enquanto o Orca for ponte, ele é encontrado sozinho nos dois sistemas: `/Applications/OrcaSlicer.app/Contents/MacOS/OrcaSlicer` no Mac, `C:\Program Files\OrcaSlicer\orca-slicer.exe` no Windows. A tela de configurações permite trocar.
- Senhas e tokens locais ficam no **Keychain** (macOS) ou no **Gerenciador de Credenciais** (Windows), pela mesma biblioteca em Rust (`keyring`).
- O agente inicia com o sistema: LaunchAgent no macOS, inicialização do Windows. Os dois aparecem do mesmo jeito para você ("Iniciar com o computador").
- A conexão MCP é configurada sozinha nas CLIs dos dois sistemas: o app sabe onde fica o arquivo de configuração de cada CLI em cada sistema e oferece um botão "Conectar Claude Code / Codex / Gemini".

**Os dois computadores trabalhando juntos**
- **Tudo que importa mora na nuvem:** produtos, perfis, arquivos 3MF/STL (Supabase Storage), fila, pedidos e configurações do app. Você abre o Mac e o projeto que estava no PC já está lá.
- **Arquivos sob demanda:** o modelo baixa quando você abre e fica em cache local. Edição salva sobe uma versão nova; duas edições ao mesmo tempo viram duas versões, nunca uma sobrescreve a outra.
- **Um "dono" por impressora:** se o Mac e o PC estão na mesma rede, só um agente conversa com cada impressora (o primeiro que pegar a vez, com renovação a cada poucos segundos). Se aquele computador desliga ou dorme, o outro assume sozinho. Assim nunca são dois comandos brigando.
- **Mac em outro lugar:** fora da oficina, o Mac controla a impressora **através** do agente que está na rede dela, via nuvem. Do seu ponto de vista é o mesmo botão.
- **Fatiar em um, imprimir pelo outro:** fatiou no Mac na sala? O G-code sobe para a nuvem e o agente do PC na oficina manda para a Kobra.
- **Mesmos resultados:** o app grava a versão do motor (Brixell ou Orca) usada por cada perfil. Mac e PC fatiam a mesma peça e chegam ao mesmo tempo e às mesmas gramas. Se as versões forem diferentes, o app avisa.

**Distribuição e atualização (fase atual: sem pagar Apple nem certificado)**
- **macOS:** `.dmg` universal com assinatura **ad-hoc** (grátis, necessária para rodar em Apple Silicon). Na primeira abertura: Ajustes do Sistema → Privacidade e Segurança → "Abrir Mesmo Assim" (ou `xattr -dr com.apple.quarantine` no Terminal). O site e o instalador mostram o passo com imagens.
- **Windows:** instalador sem assinatura. No aviso do SmartScreen: "Mais informações → Executar assim mesmo".
- **Atualização automática** nos dois (Tauri Updater) com chave própria e grátis (minisign), sem relação com a Apple.
- **Quando o app der certo:** conta Apple Developer (notarização) e certificado do Windows. Muda só o CI, nada no código.
- **CI:** cada pull request compila e testa em macOS e Windows (GitHub Actions). Nada entra na `main` funcionando só em um sistema.
- **Testes de paridade:** lista de verificação por versão nos dois sistemas (detalhes na skill `brixell-plataformas`).

### 4.10 Skills do projeto (para quem desenvolve)

O repositório traz skills para Claude Code (`.claude/skills`), Codex e Gemini (`.agents/skills`, `.gemini/skills`):
- **Design:** Impeccable, Taste (`design-taste-frontend`, `taste-copywriting`), skills do Emil Kowalski (animação, gestos, layout shift, pesquisa de UI...), `web-design-guidelines`.
- **Boas práticas:** `rust-best-practices`, `tauri-v2`, `vercel-react-best-practices`, `vercel-composition-patterns`, `api-and-interface-design`, `code-review-and-quality`, `test-driven-development`, `webapp-testing`, `documentation-and-adrs`, `git-workflow-and-versioning`, `debugging-and-error-recovery`, `accessibility-engineering`.
- **Segurança:** `security-and-hardening`, `security-review`.
- **Infra e dados:** `supabase`, `supabase-postgres-best-practices`, `ci-cd-and-automation`, `observability-and-instrumentation`, `shipping-and-launch`, `mcp-builder`.
- **Performance:** `performance-optimization`, `core-web-vitals`, `web-quality-audit`.
- **SEO e Google:** `seo-audit`, `seo`, `ai-seo`, `schema`, `programmatic-seo`, `site-architecture`, `link-building`.
- **Próprias:** `brixell-convencoes` (regras + mapa de qual skill usar), `brixell-plataformas` (macOS/Windows), `brixell-google-ranking` (site no Google e nas IAs).

E o app entrega para as CLIs dos usuários (`skills/`): `brixell-economia-tokens` e `brixell-seo-marketplace` (anúncios que ranqueiam na Shopee, ML e TikTok Shop).

### 4.11 Contas e papéis (admin, suporte, usuário)

Toda conta tem um papel. Ele decide o que a pessoa vê e faz, no app e no painel web.

| Papel | Quem é | O que pode |
|---|---|---|
| **Admin** | Equipe Brixell (você) | Tudo: todas as empresas, planos, liberar ou bloquear contas, ver métricas gerais, gerenciar plugins publicados e papéis de outras pessoas. |
| **Suporte** | Equipe Brixell que atende clientes | Ver a conta de um cliente **só quando o cliente libera** (acesso temporário, com prazo), ler pedidos, fila, logs e diagnósticos da impressora para ajudar. Não mexe em dinheiro, tokens de loja nem apaga dados. |
| **Usuário** | Quem usa o Brixell no dia a dia | Tudo dentro da própria empresa: fatiar, imprimir, pedidos, estoque, lojas, plugins próprios. Nunca enxerga outra empresa. |

- O papel mora no banco (`usuarios.papel`) e é checado em dois lugares: nas regras RLS do Supabase (o banco recusa o que o papel não permite) e na interface (botões que o papel não pode usar nem aparecem).
- Admin e suporte são papéis **da plataforma**, não de uma empresa. Um usuário comum nunca vira admin pelo app; só outro admin promove.
- Todo acesso do suporte a uma conta fica registrado em `auditoria` (quem, quando, o quê), e o cliente vê esse histórico.
- Login: e-mail e senha ou link mágico, mais login com Google. Admin e suporte usam verificação em duas etapas obrigatória.
- Futuro: dentro de uma empresa, papéis de equipe (dono, operador da oficina) usando a mesma estrutura.

### 4.12 Plugins (funções próprias, estilo WordPress)

Se falta uma função no app, a pessoa cria ou instala um **plugin** que vale **só para a conta dela**. Ninguém mais recebe aquele plugin.

**O que um plugin pode fazer**
- Adicionar uma ferramenta nova (ex.: "calcular preço com a minha fórmula", "gerar etiqueta no meu modelo").
- Reagir a eventos: pedido novo, impressão terminou, filamento acabando, produto criado.
- Adicionar um painel ou aba na interface (ex.: um relatório que só ela usa).
- Adicionar campos próprios em produtos e pedidos.
- Aparecer para a IA: toda ferramenta de plugin vira também uma ferramenta MCP, então a CLI da pessoa já consegue usar.

**Como funciona por dentro**
- Cada plugin é um pacote com `plugin.json` (nome, versão, autor, **permissões pedidas**) e o código compilado para **WebAssembly**.
- Roda isolado (sandbox WebAssembly no Rust). O plugin só enxerga o que a API de plugins entrega e só com as permissões que a pessoa aceitou na instalação, tipo "ler pedidos", "controlar impressora", "acessar a internet em tal site". Sem permissão, a chamada é recusada.
- WebAssembly roda igual no macOS e no Windows, e aceita várias linguagens (Rust, TypeScript, Python). Por isso foi escolhido em vez de scripts soltos.
- Painéis de interface rodam num iframe isolado, falando com o app só por mensagens.
- A lista de plugins instalados e as configurações ficam na conta (Supabase), presas ao `empresa_id`. Trocou de computador? O plugin vem junto.
- Plugin com erro é desligado sozinho e avisa, sem derrubar o app.

**Criar um plugin**
- Pela IA: "crie um plugin que calcula o frete do meu jeito". A CLI usa a skill `brixell-plugins` (modelo de projeto, API e exemplos), compila e instala na conta.
- À mão: modelo de projeto + documentação da API de plugins.
- Depois (se fizer sentido): uma loja de plugins revisados pelo admin, para quem quiser compartilhar. Até lá, cada plugin é privado.

## 5. Funções extras que eu recomendo (e por quê)

1. **Calculadora de lucro real por canal:** a maior parte de quem vende impressão 3D não sabe a margem de verdade depois das taxas.
2. **Estoque preditivo:** imprime os campeões nas horas paradas (madrugada), para despachar no mesmo dia e subir de nível nos marketplaces.
3. **Detecção de falha pela câmera com pausa automática:** economiza filamento e noites.
4. **Manutenção preventiva:** conta horas por impressora e avisa na hora de trocar o bico, limpar a mesa ou lubrificar.
5. **Rastreio completo:** o pedido sabe a impressora, o rolo e o arquivo que o produziram. Reclamação de defeito vira dado.
6. **Bot no Telegram/WhatsApp:** "pedido novo", "impressão terminou", "fila vazia", e comandos como `/status`.
7. **Biblioteca de arquivos com versões:** STL, 3MF e perfis versionados por produto, para nunca perder "aquele ajuste que funcionava".
8. **Verificador de licença de modelos:** protege a loja de denúncia de propriedade intelectual.
9. **Modo "pedido personalizado":** cliente manda nome ou texto, a IA gera o 3MF parametrizado (chaveiro com nome, placa) e já fatia.
10. **Painel de saúde da loja:** atraso de envio, avaliações, perguntas sem resposta. Junta as auditorias e a manutenção mensal da Shopee que você já faz.
11. **Simulador "e se":** "se eu baixar R$2, quanto preciso vender a mais para lucrar igual?".
12. **Modo offline da oficina:** caiu a internet e a fila continua rodando. Sincroniza depois.

## 6. Tecnologias

| Camada | Escolha |
|---|---|
| Desktop | Tauri 2, Rust (workspace Cargo), React + TypeScript + Tailwind, react-three-fiber + drei — macOS (universal) e Windows |
| Motor de fatiamento | Motor Brixell em Rust (`crates/slicer`, rayon para paralelismo); OrcaSlicer CLI como ponte até o motor cobrir tudo |
| Agente local / drivers | Rust (tokio, rumqttc, reqwest), roda junto do app e na bandeja |
| Banco local | SQLite (fila offline e cache) |
| Nuvem | Supabase (Postgres, Auth, Storage, Realtime, Edge Functions) |
| Web | Next.js (App Router) como PWA, hospedado na Vercel |
| Workers / agendados | Funções agendadas para sincronizar lojas, reprocessar webhooks e mandar alertas |
| IA | Servidor MCP no desktop (stdio + HTTP local), skill `brixell-economia-tokens`; geração de imagem por chave do usuário |
| Plugins | WebAssembly em sandbox no Rust (wasmtime/Extism), painéis em iframe isolado |
| Credenciais locais | `keyring` (Keychain no macOS, Gerenciador de Credenciais no Windows) |
| Distribuição | `.dmg` universal com assinatura ad-hoc (macOS) e instalador NSIS sem assinatura (Windows), Tauri Updater com chave própria. Assinatura paga (Apple/Windows) só quando o app der retorno (§4.9) |
| Notificações | Bot do Telegram primeiro, WhatsApp depois |

### Estrutura do repositório (monorepo)

```
brixell-slicer/
├─ apps/
│  ├─ desktop/          # Tauri + React (fatiador, agente, MCP)
│  │  └─ src-tauri/
│  └─ web/              # Next.js (ERP, painel, fábrica)
├─ crates/
│  ├─ core/             # gcode, settings, profiles, trait SlicerEngine, product.rs
│  ├─ slicer/           # motor Brixell em Rust (fatiar, perímetros, preenchimento, suportes)
│  ├─ printers/         # trait PrinterDriver + anycubic_lan, moonraker, bambu...
│  ├─ agent/            # fila local, sync com a nuvem
│  └─ mcp/              # servidor MCP e ferramentas
├─ packages/
│  ├─ db/               # schema SQL, migrações, tipos gerados
│  ├─ marketplaces/     # clientes Shopee, ML, TikTok (TypeScript)
│  └─ ui/               # componentes compartilhados
├─ supabase/            # migrações e funções
├─ skills/              # brixell-economia-tokens e outras skills para as CLIs
└─ docs/                # decisoes.md, ideias.md, plano-mestre.md
```

## 7. Banco de dados (principais tabelas)

- `empresas`, `usuarios` (com `papel`: admin, suporte ou usuário; §4.11), `acessos_suporte` (liberação temporária), `auditoria`
- `plugins_instalados` (por empresa: pacote, versão, permissões aceitas, configurações)
- Multiempresa desde o início (pensando em vender o sistema para outros makers no futuro): toda tabela de dados tem `empresa_id`.
- `impressoras` (driver, IP, número de série, horas), `eventos_impressora`
- `materiais`, `rolos` (cor, marca, peso restante, slot do ACE, custo/kg)
- `modelos` (arquivo, versão, licença, origem), `perfis`
- `produtos`, `skus` (variação → modelo + perfil + cores + gramas + tempo + custo)
- `canais` (loja Shopee, conta ML...; tokens criptografados), `anuncios` (sku ↔ canal, id externo, preço)
- `pedidos`, `itens_pedido`, `clientes`
- `trabalhos` (item → placa → impressora → rolo; status, falha, motivo)
- `placas` (agrupamento de itens fatiados juntos)
- `estoque_movimentos`, `compras`, `lancamentos_financeiros`
- `midias` (renders, fotos geradas, vídeos)
- `tarefas_ia` (o que a IA fez, com o quê, aprovado por quem)

Toda tabela com `empresa_id` e RLS (Row Level Security) no Supabase.

## 8. Segurança, licenças e legal

- **AGPL-3.0:** o repositório inteiro é AGPL. O motor Brixell é código próprio: aproveita ideias e lógica de outros fatiadores, sem copiar código. Enquanto for ponte, o OrcaSlicer é chamado como executável separado, sem misturar código. Os perfis da Anycubic são AGPL e ficam com os créditos.
- **Engenharia reversa do protocolo Anycubic:** feita só para interoperar com a impressora que você comprou. Não redistribuímos certificados, chaves nem firmware da Anycubic.
- **Tokens das lojas:** só no servidor, criptografados. O app desktop nunca recebe o token da Shopee/ML/TikTok.
- **LGPD:** dados de clientes (nome, endereço) só pelo tempo necessário para enviar e emitir nota. Acesso só por quem precisa.
- **IA com confirmação:** publicar anúncio, mudar preço, cancelar impressão e gastar crédito de geração de imagem sempre pedem um "sim".

## 9. Ordem de construção (produto final, construído em blocos)

Não é MVP: cada bloco entra **completo e polido** antes do próximo, e o conjunto forma o produto final.

| Bloco | Entrega | Depende de |
|---|---|---|
| **0. Fundação** | Monorepo, CI em macOS + Windows, empacotamento sem assinatura paga, updater, Supabase, login com papéis admin/suporte/usuário, schema base, design system | — |
| **1. Fatiador** | Interface própria (simples e avançada, cada opção explicada), abrir, posicionar, interface `SlicerEngine` com o Orca como ponte, perfis da Kobra 4 Combo, mapa do ACE, custo real | 0 |
| **1B. Motor Brixell (Rust)** | Em fases, ao lado dos outros blocos: **A** fatiar malha, perímetros, preenchimento, topo/fundo e G-code para PLA de uma cor; **B** velocidade, aceleração, resfriamento, retração e banco de testes contra o Orca; **C** suportes (normal e árvore), brim, costura; **D** multicor com o ACE (troca, purga, torre); **E** paredes de largura variável, ironing, ajuste fino. Cada fase troca o Orca no que já cobre | 1 |
| **2. Impressora** | Spike do protocolo LAN, driver Anycubic pela nuvem (login da conta), seletor com o modo local como "em breve", envio, controle, câmera, ACE, agente na bandeja | 1 |
| **3. Nuvem e painel ao vivo** | Agente → Supabase Realtime, "dono" por impressora entre Mac e PC, sincronização de arquivos, painel web, avisos no Telegram | 2 |
| **4. Catálogo e ERP** | Produtos/SKUs ligados a arquivo e perfil, estoque, rolos, financeiro | 0, 1 |
| **5. Shopee** | Pedidos por webhook, fila de produção, sincronização de estoque, criação de anúncios | 4 |
| **6. Fábrica** | Agrupamento em placas, planejamento por prazo e cor, controle de qualidade, modo tablet | 3, 5 |
| **7. IA** | Servidor MCP enxuto, skill de economia de tokens, conexão automática das CLIs, fatiamento com IA, criação de produto, imagens (3 modos) | 1, 4 |
| **8. Mercado Livre + TikTok Shop** | Mesmos recursos da Shopee | 5 |
| **9. Polimento** | Detecção de falha, manutenção, relatórios, NF-e, driver Anycubic LAN e outros drivers, site do Brixell | todos |
| **10. Plugins** | API de plugins, sandbox WebAssembly, permissões, painéis, eventos, skill `brixell-plugins`, plugins por conta | 4, 7 |

Os blocos 2 (impressora) e 4 (ERP) podem andar em paralelo depois do bloco 1.

**Custo realista do motor Brixell:** é o maior pedaço do projeto. Um fatiador do nível do Orca levou anos de muita gente. Reimplementando as ideias que dão certo nele, o motor cabe em cerca de **4 a 6 blocos de trabalho** (fases A a E), mais semanas de impressão de teste na Kobra. Por isso ele anda ao lado dos outros blocos, e o Orca garante que o app fatia certo desde o bloco 1. A fase A já mostra a velocidade; a troca completa vem no fim.

**Por que os papéis estão no bloco 0:** papel é parte do login e do banco. Se entrar depois, toda tabela e toda regra RLS precisa ser refeita. Entrando junto com o schema base, cada bloco seguinte já nasce sabendo quem pode o quê.

**Por que os plugins são o bloco 10:** um plugin só é útil se puder mexer em pedidos, produtos, impressoras e IA, e essas partes só existem depois dos blocos 4 e 7. A API de plugins também precisa ficar estável (mudar depois quebra o plugin de cada usuário), então ela entra quando o resto já se firmou. Desde o bloco 0 o código já separa as funções em módulos com interfaces claras, o que deixa o encaixe dos plugins simples.

## 10. Riscos e perguntas em aberto

0. **Motor de fatiamento próprio:** risco de qualidade (peça que falha) e de prazo. Mitigação: banco de testes com peças de referência, comparação automática com o Orca e troca só quando empata ou ganha.
1. **Protocolo LAN da Kobra 4 Combo:** só se confirma testando na sua impressora. É o risco número 1, por isso é a primeira tarefa do bloco 2.
2. **Aprovação nas APIs:** Shopee e TikTok exigem cadastro e aprovação do app. Vale pedir cedo, porque a aprovação demora.
3. **CNPJ/NF-e:** define se a emissão de nota entra já ou fica para o bloco 9.
4. **Vender para outros makers?** Se sim, o multiempresa e a cobrança entram no desenho desde o bloco 0. O schema já está preparado.
5. **Repositório público ou privado:** o updater baixa `latest.json` das releases do GitHub. Com o repositório privado, o app instalado não consegue baixar. Como o código é AGPL, deixar público resolve; a alternativa é hospedar as releases em outro lugar (decisão em `docs/decisoes.md`).
6. **Nome final do produto:** é só trocar em dois arquivos.
7. **Conta Apple Developer:** adiada até o app dar retorno. Até lá, distribuição com assinatura ad-hoc e o passo "Abrir Mesmo Assim".
8. **Domínio:** escolher e registrar o domínio do Brixell antes do bloco 9 (site).
