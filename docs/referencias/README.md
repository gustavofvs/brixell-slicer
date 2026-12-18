# Referências visuais

Material de consulta para a reforma da interface do desktop. Capturado no Mac do Gustavo em 18/12/2026.
São referências de estudo: não copie arte, logos nem textos dessas marcas para o app.

## `openwork/` — openworklabs.com (1440 px de largura)

| Arquivo | Seção |
|---|---|
| `pagina-inteira.png` | página toda |
| `01-hero.png` | topo, título, botões, selos |
| `02-desktop-app.png` | "From spreadsheet to dashboard" com a janela do app |
| `02b-janela-do-app-2x.png` | a janela do app em 2x (barra lateral, cards, campo de tarefa) |
| `03-gateways.png` | AI Gateway e MCP Gateway (listas de integrações) |
| `04-workbot.png` | "Ask Workbot" com card de chat |
| `05-comparacao-faq.png` | acordeões de comparação e FAQ |
| `06-precos-rodape.png` | faixa de preço e rodapé |

### Medidas (lidas do CSS da página)

**Cores (variáveis `--lp-*`)**

| Token | Valor | Uso |
|---|---|---|
| ink | `#011627` | texto principal, botão primário |
| page | `#fcfdfe` | fundo |
| tonal | `#f0f4f9` | faixas e blocos de destaque |
| body | `#4b5563` | parágrafos |
| muted | `#5e6877` | texto secundário |
| faint | `#5b6b80` | rótulos |
| border | `#e5e7eb` | divisórias |
| blue | `#2563eb` | acento (pouco usado) |
| status / dot | `#059669` / `#10b981` | status "ok" |
| terminal | `#0b1e30` | blocos escuros |

Paleta neutra azulada, sem violeta. O acento aparece quase só na arte do hero.

**Tipografia**
- Inter em tudo; uma fonte pixelada (FK Raster) só no logotipo gigante.
- h1 52 px / peso 500 / entrelinha 1,08 / tracking −2,34 px (−0,045 em).
- h2 44 px / peso 300 / entrelinha 50 px / tracking −0,66 px.
- Parágrafo 18 px / 28 px, cor body. Texto de interface 13–16 px; rótulos 11–12 px.
- Pesos usados: 300, 400 e 500. Nada de 700.

**Espaçamento**
- Conteúdo com largura máxima de 1176 px e 24 px de margem lateral.
- Gaps mais comuns: 8, 6, 12 e 10 px; entre colunas, 48 px; seções separadas por 80–112 px (`mt-20`/`mt-28`).
- Paddings comuns: 12 px, 15×20 px, itens de lista 32 px de altura com 10 px de lado.

**Raios**
- Botões e pílulas: 9999 px (totalmente redondos).
- Itens de menu e linhas: 8 px. Cards: 12–16 px. Janela do app: 14 px. Bloco grande: 24 px.

**Sombras** (sempre com a cor ink, nunca preto puro)
- Contorno fino: `0 0 0 1px rgba(1,22,39,.08)`.
- Card elevado: `0 0 0 1px rgba(1,22,39,.08), 0 2px 4px rgba(1,22,39,.04), 0 32px 64px -24px rgba(1,22,39,.22)`.
- Popover: `0 0 0 1px rgba(1,22,39,.1), 0 8px 24px -12px rgba(1,22,39,.18)`.

**Animações**
- Quase tudo em 150 ms: cor e fundo com `cubic-bezier(.4,0,.2,1)`; botões com `cubic-bezier(.22,1,.36,1)` (sai rápido e assenta); transform com `cubic-bezier(0,0,.2,1)`.
- Uma única transição de 300 ms. Respeita `prefers-reduced-motion`.
- Botões têm `focus-visible` com contorno.

## `anycubic/` — Anycubic Slicer Next 2.0.0.7 (Retina, 2x)

| Arquivo | O que mostra |
|---|---|
| `01-preparar-mesa.png` | tela Preparar inteira com o cubo de 20 mm |
| `02-mesa-detalhe.png` | mesa da Kobra 4: chapa PEI com texto, grade, ícones da placa no canto, nome da placa |
| `03-cubo-de-vista-eixos.png` | cubo de navegação (Top/Left/Front) e eixos X vermelho, Y verde, Z azul |
| `04-barra-de-ferramentas.png` | barra de ferramentas sobre a mesa |
| `05-pre-visualizacao.png` | tela Preview depois de fatiar |
| `06-legenda-tipos-de-linha.png` | legenda com tempo, %, metros e gramas por tipo de linha, olhinho para esconder |
| `07-miniatura-da-placa.png` | miniatura da placa no canto |
| `08-barra-de-movimentos-e-gcode.png` | barra horizontal de movimentos, trecho de G-code e cubo de vista |

Pontos fortes da mesa deles: chapa com textura e textos impressos, origem e eixos coloridos no canto, cubo de vista clicável.

## `brixell-atual/` — o Brixell hoje (commit `47c91ff`, Retina)

| Arquivo | Tela |
|---|---|
| `01-inicio.png` | Início |
| `02-preparar-cubo.png` | Preparar com o cubo e as ferramentas de mover/girar |
| `03-visualizar-camadas.png` | Visualizar depois de fatiar (16 min, 3,57 g, R$ 0,60) |
| `antes-camadas-cubo-fatiado.png` | interface anterior, para comparar |

Problemas vistos nessas capturas:
- O logo "Brixell" fica embaixo dos botões vermelho/amarelo/verde da janela (falta espaço à esquerda da barra).
- "Rascunho" aparece cortado nos botões de Acabamento.
- No Preparar, o cubo tem uma sombra preta quadrada à esquerda e a parte de baixo parece afundada na mesa.
- Com a janela em segundo plano, a interface não se redesenha (ficou presa em "Fatiando" até o app voltar para a frente).
