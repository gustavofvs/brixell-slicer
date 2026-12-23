---
title: Falta de material (subextrusão)
head: Subextrusão: falhas e buracos na impressão 3D
group: Quando dá errado
description: Linhas finas, buracos e paredes que não encostam: o bico está soltando menos plástico do que devia. Do entupimento ao ajuste de fluxo.
updated: 2026-12-23
---
**Subextrusão é quando sai menos plástico do que o fatiador pediu. Aparecem linhas separadas, buracos no topo e paredes que não encostam.** Quase sempre há um aperto no caminho do filamento ou velocidade demais para o bico derreter.

## Comece por aqui

1. **O rolo gira livre?** Um nó ou rolo preso já causa falha.
2. **O bico está limpo?** Esquente e empurre o filamento com a mão. Ele deve cair reto. Se sai torto ou aos poucos, há entupimento.
3. **O motor estala?** Estalo quer dizer que ele tenta empurrar e não consegue.
4. **A falha aparece só em partes rápidas?** Então o bico não dá conta de derreter.

## O limite do bico

Cada bico derrete uma quantidade máxima por segundo. O fatiador precisa respeitar esse número, que se chama **velocidade volumétrica máxima**. A conta é:

**largura da linha × altura da camada × velocidade = volume por segundo**

Uma linha de 0,42 mm, em camada de 0,2 mm, a 200 mm/s, pede 16,8 mm³/s. Os perfis comuns de PLA dos fabricantes limitam entre 12 e 15 mm³/s. O PETG costuma ficar entre 8 e 12, e o TPU, perto de 3.

Se passou do limite, há três saídas: menos velocidade, camada mais fina ou bico mais quente.

## Quando mexer no fluxo

Só depois do resto. Com o caminho livre e a velocidade certa, faça o teste de fluxo e some o resultado ao filamento. Mudar o fluxo para esconder um entupimento piora a próxima peça.

## Só o topo tem buracos?

Aí pode ser pouca camada em cima. Use 5 camadas no topo com altura de 0,2 mm, ou aumente o [preenchimento](/guias/preenchimento) para a tampa ter onde apoiar.

## No Brixell

O limite já vem no perfil de cada filamento e o motor diminui a velocidade sozinho para não passar dele. Os testes de fluxo e de velocidade máxima estão em [calibrar](/docs/calibrar).
