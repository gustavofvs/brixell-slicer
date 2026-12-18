---
name: brixell-seo-marketplace
description: Como a IA do Brixell Slicer escreve e otimiza anúncios para aparecerem na busca da Shopee, do Mercado Livre e do TikTok Shop. Use ao criar produto, gerar textos de anúncio, revisar anúncio fraco ou sugerir melhorias pelo servidor MCP do Brixell.
---

# Anúncios que aparecem na busca dos marketplaces

Siga também `brixell-economia-tokens`. Use os dados das ferramentas (`analisar_modelo`, `calcular_custo`, `brixell://contexto`). **Nunca invente** medida, material, cor ou prazo.

## O que faz um anúncio ranquear (vale para os três)

1. **Relevância:** as palavras que o comprador digita estão no título, nos atributos e na descrição.
2. **Conversão:** muitos cliques que viram venda (foto principal forte, preço competitivo, frete).
3. **Reputação:** avaliações, envio no prazo, poucas devoluções. Por isso o anúncio precisa ser **fiel**: devolução derruba o ranking.
4. **Atributos completos:** os filtros da busca usam os atributos. Campo vazio = anúncio fora do filtro.

## Antes de escrever: pesquisa

- Liste 10 a 20 termos pelo autocompletar da busca do próprio marketplace (o termo que a pessoa digita ali, não no Google).
- Veja os 5 primeiros anúncios do termo principal: como escrevem o título, que atributos preenchem, faixa de preço, quantas fotos.
- Escolha **1 termo principal** e **2 a 4 secundários**.

## Título

| Canal | Limite | Padrão |
|---|---|---|
| Shopee | até 120 caracteres | Produto + termo principal + diferencial + material/medida + uso |
| Mercado Livre | até 60 caracteres (confira o limite da categoria) | Produto + marca/modelo compatível + característica principal. Sem palavras promocionais |
| TikTok Shop | curto e direto, confira o limite atual | Produto + benefício. O vídeo vende mais que o título |

Regras:
- Termo principal nas primeiras palavras.
- Sem repetir palavra, sem CAIXA ALTA inteira, sem emoji, sem "promoção", "frete grátis" ou "melhor preço" (os marketplaces punem).
- Compatibilidade explícita quando for acessório ("Suporte para Controle PS5", "Compatível com Echo Dot 5").

## Atributos

Preencha **todos** os obrigatórios e o máximo de opcionais, com os dados medidos: material (PLA, PETG...), cor real do filamento, dimensões e peso da peça e da embalagem, quantidade de peças, marca (a sua), condição (novo).

## Descrição

1. Primeira linha: o que é e para que serve, com o termo principal.
2. Benefícios em lista curta (3 a 5).
3. Especificações: medidas, material, peso, cor, itens inclusos.
4. Cuidados: impressão 3D tem linhas de camada visíveis; não use em calor acima de X °C (conforme o material).
5. Prazo de produção e envio reais.
6. Termos secundários usados de forma natural, sem lista de palavras soltas.

## Fotos (ligado ao §4.7 do plano)

- Principal: fundo branco, peça ocupando ~80% do quadro, cor real.
- Depois: em uso, escala (mão ou objeto conhecido), detalhe do acabamento, medidas desenhadas, o que vem na caixa.
- Shopee e ML: 1:1. TikTok Shop: vale um vídeo vertical curto mostrando a peça.

## Preço

Use `calcular_custo` com as taxas do canal (comissão, taxa fixa, frete). Mostre preço mínimo (margem zero), sugerido (margem alvo do contexto) e o preço dos 5 primeiros concorrentes.

## Saída da ferramenta

Devolva para o app um JSON por canal: `titulo`, `descricao`, `atributos`, `palavras_chave`, `preco_sugerido`, `avisos` (o que faltou medir ou confirmar). O usuário revisa antes de `publicar_anuncio`.

## Melhorar anúncio que não vende

Peça ao app as métricas do anúncio (visitas, conversão, posição para o termo). Pouca visita → título e atributos. Muita visita e pouca venda → foto principal, preço, frete e avaliações.
