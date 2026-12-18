---
name: brixell-google-ranking
description: Plano e rotina para o site do Brixell Slicer aparecer no Google, no Bing e nas respostas de IA quando alguém pesquisa por slicer, fatiador, Kobra 4, ERP de impressão 3D e afins. Use ao criar ou mexer no site, na documentação pública, no README, nas páginas de download ou ao pedirem "aparecer no Google", "ranquear", "SEO do site".
---

# Brixell no Google

Objetivo: quem pesquisa "slicer para Kobra 4 Combo", "fatiador 3D com ERP", "gerenciar pedidos Shopee impressão 3D" ou "alternativa ao Anycubic Slicer Next" encontra o Brixell na primeira página, e as IAs (ChatGPT, Gemini, AI Overviews, Perplexity) citam o Brixell.

Esta skill organiza o trabalho. Os detalhes técnicos vêm das skills instaladas:

| Parte | Skill |
|---|---|
| Auditoria técnica e on-page | `seo-audit`, `seo`, `web-quality-audit` |
| Velocidade (Core Web Vitals contam no ranking) | `core-web-vitals` |
| Estrutura do site e links internos | `site-architecture` |
| Dados estruturados (JSON-LD) | `schema` |
| Páginas em escala (por impressora, por material) | `programmatic-seo` |
| Aparecer em respostas de IA | `ai-seo` |
| Links de outros sites | `link-building` |

## 1. Base técnica (antes de publicar o site)

- Site em Next.js com renderização no servidor ou estática: o Google precisa ver o conteúdo sem rodar JavaScript.
- Domínio próprio com HTTPS, uma URL por página, `canonical` em todas.
- `sitemap.xml` e `robots.txt` gerados no build. `llms.txt` com o resumo do produto e links das páginas principais.
- `lang="pt-BR"` e versão em inglês em `/en` com `hreflang`. O público de slicer é global, o de ERP para Shopee/ML é Brasil.
- Core Web Vitals no verde em celular: LCP < 2,5 s, INP < 200 ms, CLS < 0,1.
- Imagens em AVIF/WebP com `alt` descritivo; vídeos com miniatura e transcrição.
- JSON-LD: `SoftwareApplication` (sistema operacional: macOS, Windows; preço; avaliações reais quando existirem), `Organization`, `BreadcrumbList`, `HowTo`/`TechArticle` nos tutoriais.

## 2. Cadastro nos buscadores (no dia do lançamento)

- **Google Search Console:** verificar o domínio por DNS, enviar o sitemap, pedir indexação da home e da página de download.
- **Bing Webmaster Tools:** importar do Search Console. O Bing alimenta o ChatGPT e o Copilot.
- **IndexNow** no build, para o Bing e o Yandex saberem na hora quando uma página muda.
- Perfil da empresa no Google, se houver endereço comercial.

## 3. Pesquisa de palavras-chave

Antes de escrever qualquer página, levante e salve em `docs/seo/palavras-chave.md`:
- **Termos com intenção clara:** "slicer kobra 4", "orcaslicer kobra 4 combo perfil", "anycubic slicer next alternativa", "controlar impressora 3d pelo celular", "erp impressão 3d", "gestão de pedidos shopee impressão 3d", "calcular preço peça impressa 3d".
- **Perguntas reais:** Google "As pessoas também perguntam", Reddit (r/3Dprinting, r/BambuLab, r/anycubic), grupos e fóruns brasileiros de impressão 3D, YouTube.
- Para cada termo: volume aproximado, dificuldade, intenção (aprender, comparar, baixar) e a página que vai responder.
- Fontes: Search Console (depois do lançamento), Google Trends, autocompletar do Google e do YouTube, ferramentas de palavras-chave disponíveis.

## 4. Páginas que ranqueiam

- **Home:** o que é, para quem, download para macOS e Windows. Título com "slicer" + "impressão 3D".
- **Por impressora** (`/impressoras/kobra-4-combo`, `/impressoras/bambu-a1`...): perfis, recursos suportados, guia de conexão. Só crie a página quando a impressora for suportada de verdade.
- **Comparações honestas:** "Brixell vs Anycubic Slicer Next", "Brixell vs OrcaSlicer", com tabela e sem atacar ninguém.
- **Calculadoras grátis:** preço de peça impressa, custo de filamento, taxas da Shopee/ML. Ferramentas grátis atraem links e buscas.
- **Tutoriais:** "como configurar modo LAN da Kobra 4", "como precificar peças 3D para a Shopee". Resolvem uma dúvida real do começo ao fim.
- **Documentação pública** (`/docs`), indexável, com busca.
- **Changelog** público: conteúdo novo frequente.

Cada página: um termo principal no título (até ~60 caracteres), no H1, na URL e no primeiro parágrafo; meta description com benefício claro (até ~155); links internos para 2 ou 3 páginas relacionadas.

## 5. Aparecer nas respostas de IA

- Frases autocontidas e factuais logo no começo das páginas ("O Brixell Slicer é um fatiador gratuito e de código aberto para macOS e Windows que...").
- Tabelas de comparação e listas de recursos fáceis de citar.
- Presença onde as IAs leem: README do GitHub bem escrito, Reddit, YouTube, sites de comparação, diretórios de software open source.
- Veja `ai-seo` para o resto.

## 6. Autoridade (links)

- Repositório no GitHub com README forte (o repositório costuma ranquear sozinho).
- Listagem em diretórios: AlternativeTo, Product Hunt, awesome-lists de impressão 3D, Printables/MakerWorld (perfil com link).
- Vídeos no YouTube e no TikTok mostrando o fluxo pedido → impressão, com link na descrição.
- Parcerias com criadores de impressão 3D brasileiros.
- Nada de comprar link sem `rel="sponsored"`. Veja `link-building`.

## 7. Rotina mensal

1. Search Console: páginas que perderam clique, consultas com muita impressão e pouco clique (melhorar título e descrição).
2. Uma página nova ou atualizada por semana, a partir da lista de palavras-chave.
3. `web-quality-audit` na home, no download e em uma página de impressora.
4. Conferir se as IAs citam o Brixell: perguntar a ChatGPT, Gemini e Perplexity pelos termos principais e anotar em `docs/seo/acompanhamento.md`.
