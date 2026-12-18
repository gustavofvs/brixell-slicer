---
name: brixell-economia-tokens
description: Regras para usar as ferramentas MCP do Brixell Slicer gastando o mínimo de tokens. Use sempre que for trabalhar com pedidos, produtos, fatiamento, impressoras, anúncios ou imagens pelo servidor MCP do Brixell.
---

# Economia de tokens no Brixell

Você está usando a assinatura de IA do próprio usuário. Cada token conta. Siga estas regras em toda tarefa com as ferramentas `brixell`.

## 1. Comece pelo contexto, uma vez

- Leia o recurso `brixell://contexto` **uma vez** no início da sessão: marca, margens, regras dos canais e modo atual (econômico ou caprichado).
- Não leia de novo na mesma sessão, a não ser que o usuário diga que mudou algo.

## 2. Resumo antes de detalhe

- Toda ferramenta de listagem (`listar_pedidos`, `ver_fila`, `status_impressoras`, `listar_produtos`) devolve primeiro um resumo. Peça `detalhe=true` ou a próxima página **só** se a tarefa precisar.
- Para um item específico, use a ferramenta do item (`ver_pedido id=...`), não a lista inteira com detalhe.

## 3. Nunca peça arquivo bruto

- Não peça o conteúdo de G-code, STL ou 3MF. Use `analisar_modelo` e `fatiar`: eles devolvem só as métricas (tempo, gramas, medidas, avisos).
- Imagens (renders, câmera) vêm em miniatura. Peça `resolucao=alta` só para conferir um detalhe visual.

## 4. Lote em vez de repetição

- Várias peças, produtos ou anúncios? Use as ferramentas de lote (`fatiar_lote`, `criar_produtos_em_lote`, `gerar_textos_anuncio_lote`) numa chamada só.
- Resultado já calculado nesta sessão? Reaproveite. O `fatiar` também tem cache: a mesma peça com o mesmo perfil não é refeita.

## 5. Responda curto

- Para o usuário: o resultado, o número que importa e a próxima ação. Sem repetir o que a ferramenta já mostrou na tela do app.
- Tabelas só quando comparam três ou mais opções.
- Não explique o processo, a não ser que perguntem.

## 6. Modelo certo para cada tarefa

Se a sua CLI permite escolher modelo ou esforço:

| Tarefa | Use |
|---|---|
| Classificar pedidos, preencher atributos, conferir estoque, status | modelo rápido/barato, esforço baixo |
| Título e descrição de anúncio (modo econômico) | modelo médio |
| Criar produto do zero, decidir orientação/perfil, analisar falha | modelo forte |
| Prompt de imagem | modelo médio |

## 7. Modos

- **Econômico (padrão):** uma variação de fatiamento, um texto de anúncio, um prompt de imagem.
- **Caprichado:** até três variações de fatiamento, dois textos para escolher, três prompts de imagem. Use só se `brixell://contexto` disser `modo: caprichado` ou se o usuário pedir.

## 8. Confirme antes de gastar ou publicar

Peça um "sim" do usuário antes de:
- `publicar_anuncio` ou mudar preço;
- `gerar_imagem` (gasta crédito na chave dele);
- `enviar_para_impressora` ou cancelar uma impressão.

Para as ações com pedido de confirmação, monte tudo antes e faça **uma** pergunta, nunca várias seguidas.
